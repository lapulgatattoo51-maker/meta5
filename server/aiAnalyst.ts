import { GoogleGenAI, Type } from '@google/genai';
import type { AIExplanation, SignalCandidate, TechnicalSnapshot, Timeframe } from '../src/types/forex.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateSignalExplanation(
  signal: SignalCandidate,
  technicals: Record<Timeframe, TechnicalSnapshot>
): Promise<AIExplanation> {
  const ai = getGeminiClient();

  const contextPayload = {
    par: 'EUR/USD',
    temporalidadPrincipal: signal.timeframe,
    decisionMotor: signal.direction,
    confianzaEnsemble: signal.confidence,
    regimenMercadoHMM: signal.regime,
    precioEntrada: signal.entry,
    stopLoss: signal.stopLoss,
    takeProfit1: signal.takeProfit1,
    riesgoBeneficio: signal.riskReward,
    atrPips: signal.atrPips,
    motivoAbstencion: signal.abstentionReason,
    votosModelos: signal.modelVotes.map((m) => ({
      modelo: m.name,
      prediccion: m.prediction,
      probabilidad: m.probability,
      senales: m.featureHighlights,
    })),
    filtrosCalidad: signal.filters,
    resumenMultitemporal: {
      M5: { tendencia: technicals.M5.trend, rsi: technicals.M5.rsi14, momentum: technicals.M5.momentumScore },
      M15: {
        tendencia: technicals.M15.trend,
        rsi: technicals.M15.rsi14,
        orderBlocks: technicals.M15.orderBlocks.length,
        fvgs: technicals.M15.fvgs.length,
        patrones: technicals.M15.patterns.map((p) => p.name),
      },
      H1: { tendencia: technicals.H1.trend, rsi: technicals.H1.rsi14, momentum: technicals.H1.momentumScore },
      H4: { tendencia: technicals.H4.trend, rsi: technicals.H4.rsi14, momentum: technicals.H4.momentumScore },
    },
  };

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Analiza el siguiente estado cuantitativo en tiempo real del par EUR/USD para el sistema FOREX AI PRO y genera una explicación transparente y profesional en español (sin inventar precios distintos a los entregados). Datos del motor:\n${JSON.stringify(contextPayload)}`,
    config: {
      systemInstruction:
        'Eres el analista cuantitativo jefe de FOREX AI PRO. Tu misión es explicar con total transparencia por qué el sistema recomienda BUY, SELL o ABSTENERSE. Nunca prometas rentabilidad garantizada. Usa un tono institucional claro, preciso y directo en español.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          resumenEjecutivo: {
            type: Type.STRING,
            description: 'Síntesis en 2-3 frases de la lectura actual del mercado EUR/USD.',
          },
          motivosTecnicos: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Lista de 3 a 4 argumentos técnicos y de flujo de órdenes concretos.',
          },
          lecturaMultitemporal: {
            type: Type.STRING,
            description: 'Evaluación de la alineación o divergencia entre M5, M15, H1 y H4.',
          },
          riesgosDetectados: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Lista de 2 a 3 riesgos de mercado, volatilidad o calendario económico.',
          },
          veredictoAbstencion: {
            type: Type.STRING,
            description: 'Veredicto final sobre si existe ventaja estadística o por qué el sistema se abstiene.',
          },
        },
        required: ['resumenEjecutivo', 'motivosTecnicos', 'lecturaMultitemporal', 'riesgosDetectados', 'veredictoAbstencion'],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  const parsed = JSON.parse(rawText) as Omit<AIExplanation, 'generatedAt' | 'modelUsed'>;
  return {
    generatedAt: Date.now(),
    modelUsed: 'gemini-4-hydrogen',
    ...parsed,
  };
}

export async function askQuantAnalyst(
  question: string,
  signal: SignalCandidate,
  technicals: Record<Timeframe, TechnicalSnapshot>
): Promise<{ answer: string; modelUsed: string }> {
  const ai = getGeminiClient();

  const snapshot = {
    signal: {
      direction: signal.direction,
      confidence: signal.confidence,
      timeframe: signal.timeframe,
      regime: signal.regime,
      entry: signal.entry,
      stopLoss: signal.stopLoss,
      takeProfit1: signal.takeProfit1,
      riskReward: signal.riskReward,
      abstentionReason: signal.abstentionReason,
    },
    H1Trend: technicals.H1.trend,
    H4Trend: technicals.H4.trend,
    M15Rsi: technicals.M15.rsi14,
    M15AtrPips: technicals.M15.atr14Pips,
  };

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Contexto actual EUR/USD:\n${JSON.stringify(snapshot)}\n\nPregunta del operador:\n${question.slice(0, 600)}`,
    config: {
      systemInstruction:
        'Eres el analista cuantitativo de FOREX AI PRO. Responde en español en máximo 120 palabras, de forma técnica y objetiva, basándote estrictamente en el contexto EUR/USD recibido y recordando que la disciplina de gestión de riesgo prima sobre operar con frecuencia.',
    },
  });

  return {
    answer: (response.text ?? 'Sin respuesta disponible del analista.').trim(),
    modelUsed: 'gemini-4-hydrogen',
  };
}
