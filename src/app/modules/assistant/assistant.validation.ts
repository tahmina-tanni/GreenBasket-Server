import { z } from "zod";

export const MAX_MESSAGE_LENGTH = 500;
export const MAX_HISTORY = 10;

/** The conversation lives in the browser; the server keeps no chat history. */
export const chatSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, "Type a message first")
      .max(MAX_MESSAGE_LENGTH, `Messages can have at most ${MAX_MESSAGE_LENGTH} characters`),
    history: z
      .array(
        z
          .object({
            role: z.enum(["user", "assistant"]),
            content: z.string().trim().min(1).max(2000),
          })
          .strict(),
      )
      .max(MAX_HISTORY, `Send at most ${MAX_HISTORY} earlier messages`)
      .default([]),
  })
  .strict();

export type ChatInput = z.infer<typeof chatSchema>;

/** What the model must answer with. `productRefs` are the short refs of the catalogue list. */
export const ANSWER_JSON_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string", description: "The answer shown to the customer, in plain text." },
    productRefs: {
      type: "array",
      items: { type: "string" },
      description: "Refs (such as P3) of catalogue products recommended in the reply.",
    },
    shoppingList: {
      type: "array",
      description: "Only when the customer wants a shopping list or ingredients for a meal.",
      items: {
        type: "object",
        properties: {
          item: { type: "string" },
          quantity: { type: "string", description: "For example 2 kg or 1 dozen" },
          productRef: { type: "string", description: "Ref of the matching catalogue product" },
        },
        required: ["item", "quantity"],
      },
    },
  },
  required: ["reply", "productRefs"],
} as const;

/** Model output is untrusted input: it is validated like any request body. */
export const answerSchema = z.object({
  reply: z.string().trim().min(1),
  productRefs: z.array(z.string()).catch([]),
  shoppingList: z
    .array(
      z.object({
        item: z.string().trim().min(1),
        quantity: z.string().trim().catch(""),
        productRef: z.string().nullish().catch(undefined),
      }),
    )
    .nullish()
    .catch([]),
});
export type ModelAnswer = z.infer<typeof answerSchema>;
