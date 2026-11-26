import crypto from 'node:crypto';
import type { AuditLogEntry, SecurityStatus } from '../src/types/forex.ts';
import { quantDatabase } from './quantDatabase.ts';

interface SessionRecord {
  token: string;
  email: string;
  createdAt: number;
  expiresAt: number;
  twoFactorVerified: boolean;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i += 1) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secretBase32: string, stepOffset = 0): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % 1_000_000;
  return otp.toString().padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  const sanitized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(sanitized)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secretBase32, offset);
    if (crypto.timingSafeEqual(Buffer.from(sanitized), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

function hashPasscode(passcode: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

function verifyPasscodeHash(passcode: string, storedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(passcode, salt, 64);
  const target = Buffer.from(storedHash, 'hex');
  if (derived.length !== target.length) return false;
  return crypto.timingSafeEqual(derived, target);
}

class SecurityAndAuditStore {
  private operatorEmail = 'operador@forexaipro.local';
  private claimedPasscode: { hash: string; salt: string } | null = null;
  private totpSecret: string = encodeBase32(crypto.randomBytes(20));
  private pendingTotpSecret: string | null = null;
  private twoFactorEnabled = false;
  private fullPlatformLock = false;
  private sessions = new Map<string, SessionRecord>();
  private auditLogs: AuditLogEntry[] = [];

  constructor() {
    this.appendAudit(
      'SEGURIDAD_2FA',
      'Inicialización del motor de auditoría criptográfica SHA-256',
      'SISTEMA',
      'Cadena de auditoría inmutable iniciada para FOREX AI PRO. Modo por defecto: Solo señales hasta verificación de bróker.'
    );
  }

  public isEnvPasscodeConfigured(): boolean {
    const envCode = (process.env.APP_ADMIN_PASSCODE ?? '').trim();
    return envCode.length >= 6;
  }

  public isPasscodeConfigured(): boolean {
    return this.isEnvPasscodeConfigured() || this.claimedPasscode !== null;
  }

  public claimFirstRunPasscode(email: string, passcode: string): { ok: boolean; error?: string; token?: string } {
    if (this.isEnvPasscodeConfigured()) {
      return { ok: false, error: 'La clave maestra ya está configurada por variable de entorno.' };
    }
    if (this.claimedPasscode !== null) {
      return { ok: false, error: 'La cuenta de operador ya fue reclamada. Inicie sesión.' };
    }
    if (!passcode || passcode.trim().length < 6) {
      return { ok: false, error: 'La clave debe tener al menos 6 caracteres.' };
    }
    const cleanEmail = email.trim().slice(0, 120) || 'operador@forexaipro.local';
    this.operatorEmail = cleanEmail;
    this.claimedPasscode = hashPasscode(passcode.trim());
    const token = this.createSession(cleanEmail, !this.twoFactorEnabled);
    this.appendAudit(
      'SEGURIDAD_2FA',
      'Registro inicial de operador completado',
      cleanEmail,
      'Credencial principal hasheada con scrypt en servidor.'
    );
    return { ok: true, token };
  }

  public login(passcode: string, totpCode?: string): {
    ok: boolean;
    error?: string;
    requires2FA?: boolean;
    token?: string;
  } {
    const trimmed = passcode.trim();
    const envCode = (process.env.APP_ADMIN_PASSCODE ?? '').trim();
    let valid = false;

    if (envCode.length >= 6) {
      const a = Buffer.from(trimmed);
      const b = Buffer.from(envCode);
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (this.claimedPasscode !== null) {
      valid = verifyPasscodeHash(trimmed, this.claimedPasscode.hash, this.claimedPasscode.salt);
    } else {
      return { ok: false, error: 'Configure primero su clave de operador.' };
    }

    if (!valid) {
      this.appendAudit('SEGURIDAD_2FA', 'Intento de acceso fallido', this.operatorEmail, 'Clave de operador incorrecta.');
      return { ok: false, error: 'Clave de operador incorrecta.' };
    }

    if (this.twoFactorEnabled) {
      if (!totpCode) {
        return { ok: false, requires2FA: true, error: 'Ingrese el código 2FA de 6 dígitos.' };
      }
      if (!verifyTotpCode(this.totpSecret, totpCode)) {
        this.appendAudit('SEGURIDAD_2FA', 'Código 2FA inválido en login', this.operatorEmail, 'Verificación TOTP rechazada.');
        return { ok: false, requires2FA: true, error: 'Código TOTP inválido o expirado.' };
      }
    }

    const token = this.createSession(this.operatorEmail, true);
    this.appendAudit(
      'SEGURIDAD_2FA',
      'Sesión de operador autenticada',
      this.operatorEmail,
      this.twoFactorEnabled ? 'Autenticación verificada con 2FA TOTP.' : 'Autenticación por clave verificada.'
    );
    return { ok: true, token };
  }

  private createSession(email: string, twoFactorVerified: boolean): string {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    this.sessions.set(token, {
      token,
      email,
      createdAt: now,
      expiresAt: now + 12 * 60 * 60 * 1000,
      twoFactorVerified,
    });
    return token;
  }

  public getSession(token: string | undefined): SessionRecord | null {
    if (!token) return null;
    const rec = this.sessions.get(token);
    if (!rec) return null;
    if (Date.now() > rec.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    return rec;
  }

  public logout(token: string | undefined): void {
    if (token && this.sessions.has(token)) {
      const rec = this.sessions.get(token);
      this.sessions.delete(token);
      this.appendAudit('SEGURIDAD_2FA', 'Cierre de sesión', rec?.email ?? 'Operador', 'Token de sesión revocado.');
    }
  }

  public beginTotpEnrollment(): { secret: string; otpauthUri: string; issuer: string; account: string } {
    this.pendingTotpSecret = encodeBase32(crypto.randomBytes(20));
    const issuer = 'FOREX AI PRO';
    const account = this.operatorEmail;
    const otpauthUri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${this.pendingTotpSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
    return {
      secret: this.pendingTotpSecret,
      otpauthUri,
      issuer,
      account,
    };
  }

  public confirmTotpEnrollment(code: string, sessionToken: string | undefined): { ok: boolean; error?: string } {
    const secret = this.pendingTotpSecret ?? this.totpSecret;
    if (!verifyTotpCode(secret, code)) {
      return { ok: false, error: 'El código de 6 dígitos no coincide con el secreto TOTP actual.' };
    }
    this.totpSecret = secret;
    this.pendingTotpSecret = null;
    this.twoFactorEnabled = true;
    const session = this.getSession(sessionToken);
    if (session) {
      session.twoFactorVerified = true;
    }
    this.appendAudit(
      'SEGURIDAD_2FA',
      '2FA TOTP activado en toda la plataforma',
      session?.email ?? this.operatorEmail,
      'Autenticación de dos factores RFC 6238 verificada y vinculada.'
    );
    return { ok: true };
  }

  public verifySession2FA(code: string, sessionToken: string | undefined): { ok: boolean; error?: string } {
    const session = this.getSession(sessionToken);
    if (!session) return { ok: false, error: 'Sesión no autenticada.' };
    if (!this.twoFactorEnabled) {
      session.twoFactorVerified = true;
      return { ok: true };
    }
    if (!verifyTotpCode(this.totpSecret, code)) {
      this.appendAudit('SEGURIDAD_2FA', 'Fallo de verificación 2FA en operación', session.email, 'Código TOTP rechazado.');
      return { ok: false, error: 'Código 2FA inválido.' };
    }
    session.twoFactorVerified = true;
    this.appendAudit('SEGURIDAD_2FA', 'Verificación 2FA confirmada', session.email, 'Acceso autorizado a acciones privilegiadas.');
    return { ok: true };
  }

  public disableTotp(code: string, sessionToken: string | undefined): { ok: boolean; error?: string } {
    const session = this.getSession(sessionToken);
    if (!session) return { ok: false, error: 'Sesión requerida.' };
    if (this.twoFactorEnabled && !verifyTotpCode(this.totpSecret, code)) {
      return { ok: false, error: 'Ingrese un código 2FA válido para desactivar la protección.' };
    }
    this.twoFactorEnabled = false;
    this.fullPlatformLock = false;
    this.appendAudit('SEGURIDAD_2FA', '2FA desactivado', session.email, 'Protección de dos factores deshabilitada por el operador.');
    return { ok: true };
  }

  public setFullPlatformLock(locked: boolean, sessionToken: string | undefined): { ok: boolean; error?: string } {
    const session = this.getSession(sessionToken);
    if (!session) return { ok: false, error: 'Debe iniciar sesión primero.' };
    if (locked && !this.twoFactorEnabled) {
      return { ok: false, error: 'Active primero 2FA TOTP para habilitar el bloqueo global de la plataforma.' };
    }
    this.fullPlatformLock = locked;
    this.appendAudit(
      'SEGURIDAD_2FA',
      locked ? 'Bloqueo total con 2FA activado' : 'Bloqueo total con 2FA desactivado',
      session.email,
      locked ? 'Toda la plataforma exige sesión verificada por 2FA.' : 'Terminal en modo de observación abierta con acciones protegidas.'
    );
    return { ok: true };
  }

  public getStatus(sessionToken: string | undefined): SecurityStatus {
    const session = this.getSession(sessionToken);
    return {
      passcodeConfigured: this.isPasscodeConfigured(),
      isAuthenticated: Boolean(session),
      twoFactorEnabled: this.twoFactorEnabled,
      twoFactorVerifiedInSession: Boolean(session?.twoFactorVerified),
      fullPlatformLock: this.fullPlatformLock,
      operatorEmail: this.operatorEmail,
    };
  }

  public requirePrivilegedAccess(sessionToken: string | undefined): { ok: boolean; error?: string; actor: string } {
    const session = this.getSession(sessionToken);
    if (!session) {
      return { ok: false, error: 'Autenticación de operador requerida. Inicie sesión en Seguridad 2FA.', actor: 'Anónimo' };
    }
    if (this.twoFactorEnabled && !session.twoFactorVerified) {
      return { ok: false, error: 'Verificación 2FA TOTP requerida para ejecutar esta acción.', actor: session.email };
    }
    return { ok: true, actor: session.email };
  }

  public appendAudit(
    category: AuditLogEntry['category'],
    action: string,
    actor: string,
    details: string
  ): AuditLogEntry {
    const prevHash = this.auditLogs.length > 0 ? this.auditLogs[0].hash : '0'.repeat(64);
    const id = `AUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const timestamp = Date.now();
    const payload = `${id}|${timestamp}|${category}|${action}|${actor}|${details}|${prevHash}`;
    const hash = crypto.createHash('sha256').update(payload).digest('hex');
    const entry: AuditLogEntry = {
      id,
      timestamp,
      category,
      action,
      actor,
      details,
      prevHash,
      hash,
    };
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > 400) {
      this.auditLogs = this.auditLogs.slice(0, 400);
    }
    quantDatabase.syncAuditMirror({
      id: entry.id,
      utc_timestamp: new Date(entry.timestamp).toISOString(),
      category: entry.category,
      action: entry.action,
      actor: entry.actor,
      details: entry.details,
      hash: entry.hash,
    });
    return entry;
  }

  public getAuditLogs(category?: string, limit = 150): AuditLogEntry[] {
    const filtered = category && category !== 'TODAS'
      ? this.auditLogs.filter((item) => item.category === category)
      : this.auditLogs;
    return filtered.slice(0, limit);
  }

  public verifyAuditChain(): { valid: boolean; checkedCount: number; brokenId?: string } {
    // auditLogs[0] is newest, auditLogs[last] is genesis
    const ordered = [...this.auditLogs].reverse();
    let expectedPrev = '0'.repeat(64);
    for (const item of ordered) {
      if (item.prevHash !== expectedPrev) {
        return { valid: false, checkedCount: ordered.length, brokenId: item.id };
      }
      const payload = `${item.id}|${item.timestamp}|${item.category}|${item.action}|${item.actor}|${item.details}|${item.prevHash}`;
      const recomputed = crypto.createHash('sha256').update(payload).digest('hex');
      if (recomputed !== item.hash) {
        return { valid: false, checkedCount: ordered.length, brokenId: item.id };
      }
      expectedPrev = item.hash;
    }
    return { valid: true, checkedCount: ordered.length };
  }

  public exportAuditCsv(): string {
    const header = 'ID,Timestamp_ISO,Categoria,Accion,Actor,Detalles,Hash_SHA256,PrevHash';
    const esc = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = this.auditLogs.map((row) =>
      [
        esc(row.id),
        esc(new Date(row.timestamp).toISOString()),
        esc(row.category),
        esc(row.action),
        esc(row.actor),
        esc(row.details),
        esc(row.hash),
        esc(row.prevHash),
      ].join(',')
    );
    return [header, ...rows].join('\n');
  }
}

export const securityAndAudit = new SecurityAndAuditStore();
