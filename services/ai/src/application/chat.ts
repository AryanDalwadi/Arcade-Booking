import type { AiBookingDraft, AiChatCard } from '@arcade/contracts';
import type { AiClient, ChatTurn, GeminiContent, GeminiPart } from '../adapters/gemini';
import { AiError } from '../http/app';
import { datesMentionedByCustomer, unwrapCustomerMessage } from '../tools/customer-dates';
import { bookingToolDeclarations } from '../tools/declarations';
import { mergeDraft, parseDraft } from '../tools/draft';
import { executeTool } from '../tools/executor';
import type { ToolAuth } from '../tools/types';

const MAX_TOOL_ROUNDS = 4;

function historyContents(messages: ChatTurn[]): GeminiContent[] {
  return messages.map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: message.content }],
  }));
}

function functionResponseParts(
  calls: Array<{ id?: string; name: string }>,
  results: Array<Record<string, unknown>>,
): GeminiPart[] {
  return calls.map((call, index) => ({
    functionResponse: {
      id: call.id,
      name: call.name,
      response: results[index] ?? { ok: false, error: 'Tool result missing' },
    },
  }));
}

export async function runBookingAssistant(input: {
  client: AiClient;
  instructions: string;
  messages: ChatTurn[];
  draft: AiBookingDraft;
  catalogUrl: string;
  bookingUrl: string;
  auth: ToolAuth;
}): Promise<{
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  draft: AiBookingDraft;
  cards: AiChatCard[];
}> {
  let draft = parseDraft(input.draft);
  const confirmedDraftDate = draft.date;
  const customerMessages = input.messages.filter((message) => message.role === 'user').map((message) => message.content);
  const customerDates = datesMentionedByCustomer(customerMessages);
  const latestCustomerMessage = unwrapCustomerMessage(customerMessages.at(-1) ?? '');
  let cards: AiChatCard[] = [];
  const contents = historyContents(input.messages);
  let inputTokens = 0;
  let outputTokens = 0;
  let model = '';

  if (!input.client.completeTurn) {
    const completion = await input.client.complete({
      instructions: input.instructions,
      messages: input.messages,
    });
    return { ...completion, draft, cards };
  }

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    const turn = await input.client.completeTurn({
      instructions: `${input.instructions}\n\nCurrent booking draft (untrusted until tools confirm):\n${JSON.stringify(draft)}`,
      contents,
      tools: round < MAX_TOOL_ROUNDS ? bookingToolDeclarations : undefined,
    });
    inputTokens += turn.inputTokens;
    outputTokens += turn.outputTokens;
    model = turn.model;

    if (turn.functionCalls.length === 0) {
      if (!turn.text) {
        throw new AiError(502, 'AI_EMPTY_RESPONSE', 'The support assistant could not produce a reply. Please try again.');
      }
      return { text: turn.text, model, inputTokens, outputTokens, draft, cards };
    }

    if (round === MAX_TOOL_ROUNDS) {
      return {
        text: turn.text || 'I have the latest booking details. Tell me what you would like to change, or continue to the booking page.',
        model,
        inputTokens,
        outputTokens,
        draft,
        cards,
      };
    }

    contents.push({
      role: 'model',
      parts: turn.modelParts.length > 0
        ? turn.modelParts
        : turn.functionCalls.map((call) => ({ functionCall: { id: call.id, name: call.name, args: call.args } })),
    });

    const results: Array<Record<string, unknown>> = [];
    for (const call of turn.functionCalls) {
      const outcome = await executeTool(call.name, call.args, {
        catalogUrl: input.catalogUrl,
        bookingUrl: input.bookingUrl,
        auth: input.auth,
        draft,
        customerDates,
        confirmedDraftDate,
        latestCustomerMessage,
      });
      draft = mergeDraft(draft, outcome.draft);
      if (outcome.cards.length > 0) cards = outcome.cards;
      results.push(outcome.result);
    }
    contents.push({ role: 'user', parts: functionResponseParts(turn.functionCalls, results) });
  }

  throw new AiError(502, 'AI_EMPTY_RESPONSE', 'The support assistant could not produce a reply. Please try again.');
}
