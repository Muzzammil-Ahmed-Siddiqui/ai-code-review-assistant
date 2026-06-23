const axios = require("axios");
const { config } = require("../config");

async function requestAiReview(reviewInput) {
  if (config.ai.provider === "gemini") {
    return requestGeminiReview(reviewInput);
  }

  if (config.ai.provider === "openai") {
    return requestOpenAIReview(reviewInput);
  }

  throw new Error(`Unsupported AI_PROVIDER: ${config.ai.provider}`);
}

async function requestOpenAIReview({ repository, pullNumber, pullTitle, pullBody, diffContext }) {
  const response = await axios.post(
    config.ai.openaiApiUrl,
    {
      model: config.ai.openaiModel,
      reasoning: { effort: config.ai.openaiReasoningEffort },
      store: false,
      instructions: getSystemInstructions(),
      input: [
        {
          role: "user",
          content: buildReviewPrompt({ repository, pullNumber, pullTitle, pullBody, diffContext })
        }
      ],
      text: {
        verbosity: "low",
        format: {
          type: "json_schema",
          name: "pull_request_review",
          strict: true,
          schema: getOpenAIReviewJsonSchema()
        }
      }
    },
    {
      headers: {
        Authorization: `Bearer ${config.ai.openaiApiKey}`,
        "Content-Type": "application/json"
      },
      timeout: 120000
    }
  );

  return JSON.parse(getOpenAIOutputText(response.data));
}

async function requestGeminiReview({ repository, pullNumber, pullTitle, pullBody, diffContext }) {
  const response = await axios.post(
    `${config.ai.geminiApiUrl}/models/${config.ai.geminiModel}:generateContent`,
    {
      systemInstruction: {
        parts: [{ text: getSystemInstructions() }]
      },
      contents: [
        {
          role: "user",
          parts: [{ text: buildReviewPrompt({ repository, pullNumber, pullTitle, pullBody, diffContext }) }]
        }
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: getGeminiReviewJsonSchema()
      }
    },
    {
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": config.ai.geminiApiKey
      },
      timeout: 120000
    }
  );

  return JSON.parse(getGeminiOutputText(response.data));
}

function buildReviewPrompt({ repository, pullNumber, pullTitle, pullBody, diffContext }) {
  return [
    `Repository: ${repository}`,
    `Pull request: #${pullNumber}`,
    `Title: ${pullTitle}`,
    `Description:\n${pullBody}`,
    "",
    "Review this diff context:",
    diffContext
  ].join("\n");
}

function getSystemInstructions() {
  return [
    "You are a senior software engineer reviewing a GitHub pull request.",
    "Find concrete correctness, security, reliability, and maintainability issues introduced by the diff.",
    "Do not comment on unchanged code unless the diff makes it newly risky.",
    "Prefer a few high-signal findings over broad style feedback.",
    "Only use line numbers that appear in the provided diff metadata.",
    "If there are no meaningful issues, return an empty findings array."
  ].join(" ");
}

function getOpenAIReviewJsonSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      summary: {
        type: "string",
        description: "One concise paragraph summarizing the review result."
      },
      findings: {
        type: "array",
        maxItems: config.review.maxReviewComments,
        items: {
          type: "object",
          additionalProperties: false,
          properties: getFindingProperties(),
          required: ["path", "line", "severity", "title", "body"]
        }
      }
    },
    required: ["summary", "findings"]
  };
}

function getGeminiReviewJsonSchema() {
  return {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description: "One concise paragraph summarizing the review result."
      },
      findings: {
        type: "array",
        maxItems: config.review.maxReviewComments,
        items: {
          type: "object",
          properties: getFindingProperties(),
          required: ["path", "line", "severity", "title", "body"]
        }
      }
    },
    required: ["summary", "findings"]
  };
}

function getFindingProperties() {
  return {
    path: {
      type: "string",
      description: "File path exactly as shown in the diff."
    },
    line: {
      type: "integer",
      description: "New-file line number from the diff metadata."
    },
    severity: {
      type: "string",
      enum: ["blocking", "major", "minor"]
    },
    title: {
      type: "string",
      description: "Short issue title."
    },
    body: {
      type: "string",
      description: "Actionable review comment explaining the issue and suggested fix."
    }
  };
}

function getOpenAIOutputText(data) {
  if (data.output_text) {
    return data.output_text;
  }

  const textChunks = [];

  for (const item of data.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) {
        textChunks.push(content.text);
      }
    }
  }

  if (textChunks.length === 0) {
    throw new Error("OpenAI response did not include output text");
  }

  return textChunks.join("");
}

function getGeminiOutputText(data) {
  const textChunks = [];

  for (const candidate of data.candidates || []) {
    for (const part of candidate.content?.parts || []) {
      if (part.text) {
        textChunks.push(part.text);
      }
    }
  }

  if (textChunks.length === 0) {
    throw new Error("Gemini response did not include output text");
  }

  return textChunks.join("");
}

module.exports = {
  requestAiReview
};
