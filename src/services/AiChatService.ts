import OpenAI from 'openai';
import { fetch as expoFetch } from 'expo/fetch';

export type AiChatContext = {
  ingredientId: number;
  ingredientName: string;
  formalName?: string;
  sourceIds?: number[];
  sourceSummary?: string;
};

export type AiChatRequest = {
  context: AiChatContext;
  message: string;
};

export interface AiChatService {
  send(request: AiChatRequest): Promise<string>;
}

const baseURL = 'https://nutri-ai.hunt-labs.net/v1';
const apiKey = process.env.EXPO_PUBLIC_NUTRI_AI_API_KEY;

function plainText(content: string): string {
  return content
    .replace(/\r\n/g, '\n')
    .replace(
      /^[ \t]*\*?(?:list_documents|search|read_page|read):[ \t]*\{[^\r\n]*\*?[ \t]*\r?\n?/gm,
      '',
    )
    .replace(/```[^\n]*\n?/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/^\s*[-*_]{3,}\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const aiChatService: AiChatService = {
  async send({ context, message }) {
    if (!apiKey) {
      throw new Error('AI API key is missing. Set EXPO_PUBLIC_NUTRI_AI_API_KEY in .env.');
    }

    const contextMessage = [
      `The question is about ${context.ingredientName}.`,
      context.formalName ? `Formal name: ${context.formalName}.` : '',
      context.sourceSummary ? `Research summaries:\n${context.sourceSummary}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const client = new OpenAI({
      apiKey,
      baseURL,
      dangerouslyAllowBrowser: true,
      maxRetries: 0,
      fetch: expoFetch,
    });

    const stream = await client.chat.completions.create({
      model: 'rag-docs',
      stream: true,
      messages: [
        {
          role: 'system',
          content:
            'Answer the user’s question directly using available ingredient and research information. Do not return only a list of sources. Explain the relevant findings first, then cite supporting sources. If the available information does not answer the question, say so clearly. Format the entire response as plain text: do not use Markdown headings, bold, italics, code fences, or Markdown lists.',
        },
        { role: 'user', content: `${contextMessage}\n\nQuestion: ${message}` },
      ],
    });

    const chunks: string[] = [];
    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content;
      if (typeof content === 'string') chunks.push(content);
    }

    const answer = plainText(chunks.join(''));
    if (!answer) {
      throw new Error('The AI response did not contain a message.');
    }

    return answer;
  },
};
