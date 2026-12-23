import { Injectable } from '@nestjs/common';
import {
  VisionHttpError,
  VisionProvider,
  VisionRequest,
  VisionSchemaError,
  buildDiagnosisJsonSchema,
  buildVisionPrompt,
} from './vision.types';

/** 대체 프로바이더: Gemini Helium. 키는 GEMINI_API_KEY env에서만 읽고, 없으면 건너뛴다. */
@Injectable()
export class GeminiVisionProvider implements VisionProvider {
  readonly name = 'gemini';
  readonly modelVersion = process.env.GEMINI_VISION_MODEL ?? 'gemini-helium';

  isConfigured(): boolean {
    return !!process.env.GEMINI_API_KEY;
  }

  async diagnose(request: VisionRequest, timeoutMs: number): Promise<unknown> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelVersion}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: buildVisionPrompt(request) },
              {
                inlineData: {
                  mimeType: request.mimeType,
                  data: request.imageBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: buildDiagnosisJsonSchema(request.allowedDiseases),
        },
      }),
    });
    if (!res.ok) {
      throw new VisionHttpError(res.status, `Gemini API 오류 ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new VisionSchemaError('Gemini 응답에 text 없음');
    try {
      return JSON.parse(text);
    } catch {
      throw new VisionSchemaError('Gemini 응답 JSON 파싱 실패');
    }
  }
}
