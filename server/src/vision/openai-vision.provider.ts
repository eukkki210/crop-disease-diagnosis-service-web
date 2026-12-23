import { Injectable } from '@nestjs/common';
import {
  VisionHttpError,
  VisionProvider,
  VisionRequest,
  VisionSchemaError,
  buildDiagnosisJsonSchema,
  buildVisionPrompt,
} from './vision.types';

/** 기본 프로바이더: GPT-6.1 Terra (strict JSON Schema). 키는 OPENAI_API_KEY env에서만 읽는다. */
@Injectable()
export class OpenAiVisionProvider implements VisionProvider {
  readonly name = 'openai';
  readonly modelVersion = process.env.OPENAI_VISION_MODEL ?? 'gpt-6.1-terra';

  isConfigured(): boolean {
    return !!process.env.OPENAI_API_KEY;
  }

  async diagnose(request: VisionRequest, timeoutMs: number): Promise<unknown> {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: this.modelVersion,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: buildVisionPrompt(request) },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${request.mimeType};base64,${request.imageBase64}`,
                },
              },
            ],
          },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'crop_diagnosis',
            strict: true,
            schema: buildDiagnosisJsonSchema(request.allowedDiseases),
          },
        },
      }),
    });
    if (!res.ok) {
      throw new VisionHttpError(res.status, `OpenAI API 오류 ${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new VisionSchemaError('OpenAI 응답에 content 없음');
    try {
      return JSON.parse(content);
    } catch {
      throw new VisionSchemaError('OpenAI 응답 JSON 파싱 실패');
    }
  }
}
