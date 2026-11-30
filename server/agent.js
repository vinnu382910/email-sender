
import 'dotenv/config';

import {
  FunctionTool,
  Gemini,
  InMemoryRunner,
  LlmAgent,
  isFinalResponse,
  stringifyContent,
} from '@google/adk';

import { z } from 'zod';

// ==================================================
// 1. ENVIRONMENT VARIABLES
// ==================================================

const requiredEnvVariables = [
  'GEMINI_API_KEY',
  'BREVO_API_KEY',
  'MAIL_FROM',
];

for (const variable of requiredEnvVariables) {
  if (!process.env[variable]?.trim()) {
    throw new Error(`${variable} is missing from .env`);
  }
}

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

const MAX_AI_ATTEMPTS = 3;
const RETRY_DELAYS = [2000, 4000];

// ==================================================
// 2. EMAIL VALIDATION
// ==================================================

const emailSchema = z.object({
  recipientEmail: z
    .string()
    .trim()
    .email('Invalid recipient email address'),

  subject: z
    .string()
    .trim()
    .min(1, 'Subject is required')
    .max(200, 'Subject is too long'),

  body: z
    .string()
    .trim()
    .min(1, 'Email body is required')
    .max(20000, 'Email body is too long'),
});

// ==================================================
// 3. BREVO EMAIL TOOL
// ==================================================

const sendEmailTool = new FunctionTool({
  name: 'sendEmail',

  description:
    'Send one professional email to a recipient using Brevo.',

  parameters: emailSchema,

  execute: async (args) => {
    try {
      const validation = emailSchema.safeParse(args);

      if (!validation.success) {
        return {
          status: 'error',
          message: validation.error.issues
            .map((issue) => issue.message)
            .join(', '),
        };
      }

      const {
        recipientEmail,
        subject,
        body,
      } = validation.data;

      console.log('\nSending email through Brevo...');
      console.log('Recipient:', recipientEmail);

      const response = await fetch(
        'https://api.brevo.com/v3/smtp/email',
        {
          method: 'POST',

          headers: {
            'api-key': process.env.BREVO_API_KEY,
            'Content-Type': 'application/json',
            accept: 'application/json',
          },

          body: JSON.stringify({
            sender: {
              name:
                process.env.MAIL_FROM_NAME ||
                'AI Email Agent',
              email: process.env.MAIL_FROM,
            },

            to: [{ email: recipientEmail }],
            subject,
            textContent: body,
          }),

          // Prevent waiting indefinitely for Brevo
          signal: AbortSignal.timeout(20000),
        }
      );

      const responseText = await response.text();

      let responseData = {};

      if (responseText) {
        try {
          responseData = JSON.parse(responseText);
        } catch {
          responseData = { message: responseText };
        }
      }

      if (!response.ok) {
        console.error('Brevo HTTP Status:', response.status);
        console.error('Brevo response:', responseData);

        return {
          status: 'error',
          message:
            responseData.message ||
            `Brevo request failed with status ${response.status}`,
        };
      }

      console.log('Email accepted by Brevo.');
      console.log('Message ID:', responseData.messageId);

      return {
        status: 'success',
        message: `Email successfully sent to ${recipientEmail}.`,
        messageId: responseData.messageId || null,
      };

    } catch (error) {
      console.error('Brevo sending exception:', error.message);

      return {
        status: 'error',
        message: error.name === 'TimeoutError'
          ? 'Brevo request timed out. Email delivery status may be uncertain.'
          : error.message || 'Email sending failed.',
      };
    }
  },
});

// ==================================================
// 4. GEMINI AGENT
// ==================================================

export const agent = new LlmAgent({
  name: 'email_dispatch_agent',

  model: new Gemini({
    apiKey: process.env.GEMINI_API_KEY,
    model: GEMINI_MODEL,
  }),

  instruction: `
You are an intelligent AI Email Assistant.

Your job is to understand user instructions, prepare professional
emails, and send emails using the sendEmail tool.

RULES:

1. Understand the user's natural-language instruction.

2. Identify the recipient's email address.
   Never invent or guess an email address.

3. If the recipient email address is missing:
   Ask the user to provide it.
   Do not call sendEmail.

4. Generate a professional and relevant email subject.

5. Generate a complete, polite and professional email body.

6. If the user asks to draft, write, prepare, or compose an email
   without asking to send it, DO NOT call sendEmail.
   Return the draft only.

7. If the user clearly requests sending an email and the recipient
   address is available, call sendEmail.

8. Send only ONE email per request.
   Never call sendEmail more than once for the same request.

9. Do not send emails containing content unrelated to the user's
   instruction.

10. Never invent or modify the recipient email address.

11. If the sendEmail tool returns status "success", confirm
    the email was sent.

12. If the sendEmail tool returns status "error", explain
    that sending failed. Never claim it was sent.

13. Keep your final response simple and clear.

14. Do not expose API keys, internal tool information, or secrets.
`,

  tools: [sendEmailTool],
});

// ==================================================
// 5. ADK RUNNER
// ==================================================

const APP_NAME = 'agentic_email_app';
const USER_ID = 'email_user';

const runner = new InMemoryRunner({
  agent,
  appName: APP_NAME,
});

// ==================================================
// 6. HELPERS
// ==================================================

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Determine whether an error may be temporary
function isRetryableError(error) {
  const message = String(error?.message || error || '').toLowerCase();

  const temporaryPatterns = [
    '503',
    'service unavailable',
    'high demand',
    'overloaded',
    'temporarily unavailable',
    '429',
    'resource exhausted',
    'rate limit',
    'too many requests',
    '500',
    'internal server error',
    '502',
    'bad gateway',
    '504',
    'gateway timeout',
    'fetch failed',
    'econnreset',
    'etimedout',
    'socket hang up',
  ];

  return temporaryPatterns.some((pattern) =>
    message.includes(pattern)
  );
}

function getFriendlyAIError(error) {
  const message = String(error?.message || error || '');

  if (
    message.includes('503') ||
    message.toLowerCase().includes('high demand') ||
    message.toLowerCase().includes('temporarily unavailable')
  ) {
    return 'Gemini is temporarily unavailable or experiencing high demand. Please try again in a few minutes.';
  }

  if (
    message.includes('429') ||
    message.toLowerCase().includes('resource exhausted') ||
    message.toLowerCase().includes('rate limit')
  ) {
    return 'Gemini API rate limit or quota has been reached. Please wait and try again, or check your API quota.';
  }

  if (
    message.toLowerCase().includes('api key') ||
    message.toLowerCase().includes('unauthorized') ||
    message.includes('401') ||
    message.includes('403')
  ) {
    return 'Gemini authentication failed. Please check your GEMINI_API_KEY.';
  }

  return `AI agent failed: ${message}`;
}

// ==================================================
// 7. HANDLE USER REQUEST WITH RETRIES
// ==================================================

export async function handleUserRequest(prompt) {
  if (
    typeof prompt !== 'string' ||
    prompt.trim().length === 0
  ) {
    throw new Error('Prompt must be a non-empty string.');
  }

  const cleanPrompt = prompt.trim();

  console.log('\n================================');
  console.log('New email agent request');
  console.log('================================');

  console.log('Model:', GEMINI_MODEL);

  // Retry Gemini execution only.
  // Never retry after the email tool has been invoked.
  for (
    let attempt = 1;
    attempt <= MAX_AI_ATTEMPTS;
    attempt++
  ) {
    let reply = '';
    let emailSent = false;
    let toolError = null;
    let email = null;
    let emailToolInvoked = false;

    try {
      console.log(
        `\nAI attempt ${attempt}/${MAX_AI_ATTEMPTS}`
      );

      // New session for each AI retry
      const session = await runner.sessionService.createSession({
        appName: APP_NAME,
        userId: USER_ID,
      });

      for await (const event of runner.runAsync({
        userId: USER_ID,
        sessionId: session.id,

        newMessage: {
          role: 'user',
          parts: [{ text: cleanPrompt }],
        },
      })) {
        // Detect ADK errors
        if (event.errorCode || event.errorMessage) {
          throw new Error(
            `ADK error: ${event.errorCode || ''} ${
              event.errorMessage || ''
            }`.trim()
          );
        }

        const parts = event.content?.parts || [];

        for (const part of parts) {
          // Track tool calls to prevent duplicate emails
          if (part.functionCall?.name === 'sendEmail') {
            emailToolInvoked = true;

            const args = part.functionCall.args || {};

            email = {
              recipientEmail: args.recipientEmail || null,
              subject: args.subject || null,
              body: args.body || null,
            };

            console.log('AI requested email sending.');
          }

          // Capture Brevo tool result
          if (part.functionResponse?.name === 'sendEmail') {
            const toolResponse =
              part.functionResponse.response || {};

            if (toolResponse.status === 'success') {
              emailSent = true;
              toolError = null;
            } else {
              emailSent = false;
              toolError =
                toolResponse.message ||
                'Email sending failed.';
            }
          }
        }

        // Capture final response
        if (isFinalResponse(event)) {
          reply = stringifyContent(event).trim();
        }
      }

      // Fallback response
      if (!reply) {
        if (emailSent) {
          reply = 'Email successfully sent.';
        } else if (toolError) {
          reply = `Email sending failed: ${toolError}`;
        } else {
          reply =
            'I could not complete the request. Please try again.';
        }
      }

      console.log('AI request completed successfully.');

      return {
        reply,
        emailSent,
        toolError,
        email,
      };

    } catch (error) {
      console.error('\nAI attempt failed:', error.message);

      // CRITICAL:
      // Do not rerun the agent if sendEmail was already invoked.
      // This prevents duplicate email delivery.
      if (emailToolInvoked) {
        console.error(
          'Email tool was already invoked. Automatic AI retry cancelled.'
        );

        throw new Error(
          'The AI failed after attempting email processing. ' +
          'Automatic retry was cancelled to prevent duplicate emails. ' +
          'Please check your email logs before trying again.'
        );
      }

      const shouldRetry =
        isRetryableError(error) &&
        attempt < MAX_AI_ATTEMPTS;

      if (!shouldRetry) {
        throw new Error(getFriendlyAIError(error));
      }

      const waitTime = RETRY_DELAYS[attempt - 1] || 4000;

      console.log(
        `Temporary Gemini error. Retrying in ${waitTime / 1000} seconds...`
      );

      await delay(waitTime);
    }
  }

  throw new Error(
    'Gemini could not process your request after multiple attempts.'
  );
}