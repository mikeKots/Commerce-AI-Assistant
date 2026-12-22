import {
  Body,
  Controller,
  Optional,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiModels, AiService } from '@nestjs/ai'; // value imports: DI tokens
import { Authenticate } from '@nestjs/authentication';
import { convertToModelMessages, type UIMessage } from 'ai';
import type { Request, Response } from 'express';
import { SpendGuard } from '../usage/spend-guard.js'; // value import: DI token
import { PaidProviderCall } from '../rate-limit/paid-provider-call.decorator.js';
import { agentOptions } from './agent.options.js';
import { chatBodySchema, type ChatBody } from './agent.schemas.js';

@Controller('agent')
export class AgentController {
  constructor(
    private readonly spend: SpendGuard,
    // Undefined when no provider at all is configured (AiModule not registered).
    @Optional() private readonly ai?: AiService,
    @Optional() private readonly models?: AiModels,
  ) {}

  // SSE: AI SDK UI message stream (works with useChat from @ai-sdk/react).
  @Authenticate({ optional: true })
  @PaidProviderCall() // every step is a paid LLM call
  @Post('chat')
  async chat(
    @Body({ schema: chatBodySchema }) body: ChatBody,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    if (!this.ai || !this.models?.has('default')) {
      throw new ServiceUnavailableException(
        'Agent is off: set ANTHROPIC_API_KEY or CHAT_URL',
      );
    }
    const refusal = this.spend.refusal('agent');
    if (refusal) {
      throw new ServiceUnavailableException(
        refusal === 'limit'
          ? 'Agent is unavailable: daily spend limit reached'
          : 'Agent is unavailable: spend tracking is down',
      );
    }
    const messages = await convertToModelMessages(
      body.messages as unknown as UIMessage[],
    );
    await this.ai
      .streamText({ ...agentOptions(messages), caller: { request } })
      .pipeUIMessageStreamToResponse(response);
  }
}
