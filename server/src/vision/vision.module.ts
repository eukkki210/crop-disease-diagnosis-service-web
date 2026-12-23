import { Module } from '@nestjs/common';
import { GeminiVisionProvider } from './gemini-vision.provider';
import { OpenAiVisionProvider } from './openai-vision.provider';
import { VisionService } from './vision.service';

@Module({
  providers: [
    OpenAiVisionProvider,
    GeminiVisionProvider,
    {
      provide: VisionService,
      useFactory: (openai: OpenAiVisionProvider, gemini: GeminiVisionProvider) =>
        new VisionService([openai, gemini]),
      inject: [OpenAiVisionProvider, GeminiVisionProvider],
    },
  ],
  exports: [VisionService],
})
export class VisionModule {}
