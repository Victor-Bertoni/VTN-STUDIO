import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const VALID_VOICES = new Set(['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr']);

let textAiClient: GoogleGenAI | null = null;
let audioAiClient: GoogleGenAI | null = null;

function getTextAi(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  if (!textAiClient) {
    textAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return textAiClient;
}

function getAudioAi(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  if (!audioAiClient) {
    audioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return audioAiClient;
}

interface ScriptSceneInput {
  id: string;
  kind: string;
  title: string;
  bullets: string[];
  equations: string[];
  table?: { headers: string[]; rows: string[][] };
  exercises?: Array<{ question: string; solution: string }>;
  callout?: string;
  caption?: string;
  currentNarration: string;
}

interface ScriptRequestBody {
  moduleId: number;
  moduleTitle: string;
  topicTitle: string;
  topicIndex: number;
  rawText: string;
  scenes: ScriptSceneInput[];
}

function extractTextFromInteraction(interaction: unknown): string {
  const data = interaction as {
    outputs?: Array<{ type?: string; text?: string }>;
  };
  if (!Array.isArray(data?.outputs)) {
    return '';
  }
  const textPart = data.outputs.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return textPart?.text?.trim() || '';
}

function extractAudioFromInteraction(interaction: unknown): string {
  const data = interaction as {
    output_audio?: { data?: string };
    outputs?: Array<{ type?: string; data?: string; audio?: { data?: string } }>;
  };
  if (data?.output_audio?.data) {
    return data.output_audio.data;
  }
  if (Array.isArray(data?.outputs)) {
    for (const part of data.outputs) {
      if (part?.type === 'audio' && part.data) {
        return part.data;
      }
      if (part?.audio?.data) {
        return part.audio.data;
      }
    }
  }
  return '';
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/script', async (req, res) => {
    try {
      const body = req.body as ScriptRequestBody;
      if (!body || !body.topicTitle || !Array.isArray(body.scenes) || body.scenes.length === 0) {
        return res.status(400).json({ error: 'Dados da aula insuficientes para gerar roteiro.' });
      }

      const ai = getTextAi();
      const prompt = [
        `Módulo ${body.moduleId}: ${body.moduleTitle}`,
        `Aula: ${body.topicTitle}`,
        `Conteúdo original do curso:`,
        body.rawText.slice(0, 4200),
        '',
        'Cenas atuais que precisam de narração natural e didática em português do Brasil (pt-BR), pronta para leitura em voz alta (sem markdown, sem asteriscos, sem siglas não explicadas na primeira menção, escrevendo fórmulas de forma fluida para o locutor):',
        JSON.stringify(
          body.scenes.map((s) => ({
            id: s.id,
            kind: s.kind,
            title: s.title,
            bullets: s.bullets,
            equations: s.equations,
            table: s.table,
            exercises: s.exercises,
            callout: s.callout || '',
            caption: s.caption || '',
          })),
          null,
          2,
        ),
      ].join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        system_instruction:
          'Você é um engenheiro agrimensor e instrutor sênior da VTN Engenharia escrevendo locuções para videoaulas técnicas curtas e objetivas em português do Brasil (pt-BR). Mantenha fidelidade absoluta aos dados técnicos enviados, use tom claro e didático, frases curtas para narração fluída, entre 30 e 65 palavras por cena, e gere legendas curtas e objetivas.',
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              scenes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    narration: { type: 'string' },
                    subtitle: { type: 'string' },
                  },
                  required: ['id', 'narration', 'subtitle'],
                },
              },
            },
            required: ['scenes'],
          },
        },
        store: false,
      });

      const rawJson = extractTextFromInteraction(interaction);
      if (!rawJson) {
        return res.status(502).json({ error: 'Resposta vazia ao gerar roteiro.' });
      }

      const parsed = JSON.parse(rawJson) as {
        scenes?: Array<{ id: string; narration: string; subtitle: string }>;
      };

      if (!Array.isArray(parsed?.scenes)) {
        return res.status(502).json({ error: 'Formato inválido no roteiro gerado.' });
      }

      return res.json({ scenes: parsed.scenes });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao gerar roteiro.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/create-lesson', async (req, res) => {
    try {
      const { title, moduleId, moduleTitle, notes } = req.body as {
        title?: string;
        moduleId?: number;
        moduleTitle?: string;
        notes?: string;
      };

      const cleanTitle = typeof title === 'string' ? title.trim() : '';
      const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
      if (!cleanTitle) {
        return res.status(400).json({ error: 'Informe o título da nova aula.' });
      }

      const ai = getTextAi();
      const prompt = [
        `Crie uma videoaula completa e objetiva em português do Brasil (pt-BR) sobre:`,
        `Título: ${cleanTitle}`,
        moduleId ? `Módulo ${moduleId}: ${moduleTitle || 'Topografia'}` : 'Aula complementar de Topografia e Geotecnologias',
        cleanNotes ? `Roteiro/notas iniciais do professor:\n${cleanNotes.slice(0, 3500)}` : '',
        '',
        'Gere 4 cenas estruturadas (abertura, conceito, formulas, sintese) com narração natural de locutor sem markdown, legendas curtas, lista de tópicos ou passos práticos (isOrderedSteps), fórmulas ou regras se aplicáveis, ponto-chave (callout) e um SVG técnico simples e bem legível dentro de viewBox="0 0 480 260" usando EXCLUSIVAMENTE as classes CSS: .ln (traço branco), .ds (tracejado cinza), .ac (destaque verde #18d20e), .bl (azul), .rd (alerta vermelho), .fa (preenchimento verde), .fw (caixa escura), .tb (título negrito), .tx (texto branco), .tm (texto secundário).',
      ].filter(Boolean).join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        system_instruction:
          'Você é um engenheiro agrimensor e designer instrucional sênior criando novas videoaulas para o curso VTN Topografia Completa. Retorne JSON válido conforme o schema.',
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              caption: { type: 'string' },
              svgInner: {
                type: 'string',
                description: 'Conteúdo interno SVG (sem tag <svg> externa) desenhado para coordenadas 0..480 x 0..260 usando classes .ln, .ds, .ac, .bl, .rd, .fa, .fw, .tb, .tx, .tm.',
              },
              openingParagraph: { type: 'string' },
              openingNarration: { type: 'string' },
              conceptTitle: { type: 'string' },
              bullets: { type: 'array', items: { type: 'string' } },
              isOrderedSteps: { type: 'boolean' },
              conceptNarration: { type: 'string' },
              equations: { type: 'array', items: { type: 'string' } },
              calloutText: { type: 'string' },
              calloutWarn: { type: 'boolean' },
              formulasNarration: { type: 'string' },
              closingNarration: { type: 'string' },
            },
            required: [
              'caption',
              'svgInner',
              'openingParagraph',
              'openingNarration',
              'conceptTitle',
              'bullets',
              'isOrderedSteps',
              'conceptNarration',
              'equations',
              'calloutText',
              'calloutWarn',
              'formulasNarration',
              'closingNarration',
            ],
          },
        },
        store: false,
      });

      const rawJson = extractTextFromInteraction(interaction);
      if (!rawJson) {
        return res.status(502).json({ error: 'Resposta vazia ao gerar nova aula.' });
      }

      const data = JSON.parse(rawJson) as Record<string, unknown>;
      return res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao gerar nova aula.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voice = 'Kore', style } = req.body as {
        text?: string;
        voice?: string;
        style?: string;
      };

      const cleanText = typeof text === 'string' ? text.trim() : '';
      if (!cleanText) {
        return res.status(400).json({ error: 'Texto da narração vazio.' });
      }

      const safeVoice = VALID_VOICES.has(voice) ? voice : 'Kore';
      const audioAi = getAudioAi();

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: style?.trim() || 'Instrutor de engenharia didático, claro e natural',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language: 'pt-BR', voice: safeVoice }],
        },
        store: false,
      });

      const audioBase64 = extractAudioFromInteraction(interaction);
      if (!audioBase64) {
        return res.status(502).json({ error: 'O modelo de voz não retornou áudio.' });
      }

      return res.json({
        audioBase64,
        mimeType: 'audio/wav',
        voice: safeVoice,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao sintetizar locução.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      return res.status(status).json({ error: message });
    }
  });

  async function buildProjectZip(backupJson?: string): Promise<Buffer> {
    const zip = new JSZip();
    const rootDir = process.cwd();
    const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.aistudio', '.next']);
    const SKIP_FILES = new Set(['.env', '.DS_Store', 'package-lock.json']);

    function walkAndAdd(currentDir: string, zipFolder: string) {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') && entry.name !== '.env.example' && entry.name !== '.gitignore') {
          continue;
        }
        const absPath = path.join(currentDir, entry.name);
        const relPath = zipFolder ? `${zipFolder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) {
            walkAndAdd(absPath, relPath);
          }
        } else if (entry.isFile() && !SKIP_FILES.has(entry.name)) {
          zip.file(relPath, fs.readFileSync(absPath));
        }
      }
    }

    walkAndAdd(rootDir, '');

    if (backupJson) {
      zip.file('public/vtn-backup.json', backupJson);
    }

    zip.file(
      'LEIA-ME-INSTALACAO.txt',
      [
        'VTN Studio - Projeto Completo para Execucao Externa',
        '====================================================',
        '',
        '1. Requisitos:',
        '   - Node.js 20 ou superior instalado (https://nodejs.org)',
        '',
        '2. Configuracao (opcional para gerar novas locucoes e roteiros com IA):',
        '   - Crie um arquivo chamado ".env" na raiz da pasta com:',
        '     GEMINI_API_KEY=sua_chave_aqui',
        '',
        '3. Como rodar localmente:',
        '   npm install',
        '   npm run dev',
        '',
        '4. Acesse no navegador:',
        '   http://localhost:3000',
        '',
        'Observacao: Se voce baixou este pacote pelo botao dentro do programa,',
        'suas aulas personalizadas, roteiros editados e configuracoes de avatar/voz',
        'ja estao salvos em public/vtn-backup.json e carregam automaticamente.',
        '',
      ].join('\n'),
    );

    return zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  app.get('/api/download-project', async (_req, res) => {
    try {
      const buffer = await buildProjectZip();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="vtn-studio-codigo-completo.zip"');
      return res.send(buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao empacotar o projeto.';
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/download-project', async (req, res) => {
    try {
      const backupPayload = req.body?.backup ? JSON.stringify(req.body.backup, null, 2) : undefined;
      const buffer = await buildProjectZip(backupPayload);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="vtn-studio-completo.zip"');
      return res.send(buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao empacotar o projeto.';
      return res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VTN Video Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
