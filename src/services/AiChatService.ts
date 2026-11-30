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

export const placeholderAiChatService: AiChatService = {
  async send({ message }) {
    await new Promise<void>((resolve) => setTimeout(resolve, 650));
    return `The model is not connected yet. But that's a great question about "${message}"`;
  },
};
