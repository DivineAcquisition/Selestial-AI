/**
 * The crawlers Selestial names in its robots.txt, each with its purpose (src/lib/seo/crawlers.ts decides the rules;
 * docs/website/02-search-visibility.md lists the sources). Pure, so the website, the staff console and the backend's
 * audit share one list. Tokens and behaviour were checked against each operator's own documentation on
 * December 14, 2026.
 */
export type CrawlerPurpose = "search" | "user_fetch" | "training";

export type Crawler = {
  /** The robots.txt product token. */
  token: string;
  operator: string;
  purpose: CrawlerPurpose;
  /** What allowing it is for, in plain words, for the staff console. */
  use: string;
  /** False when the operator says robots.txt may not apply (requests a person made). */
  followsRobots: boolean;
};

export const CRAWLERS: readonly Crawler[] = [
  { token: "Googlebot", operator: "Google", purpose: "search", use: "Google Search, including AI Overviews and AI Mode", followsRobots: true },
  { token: "Bingbot", operator: "Microsoft", purpose: "search", use: "Bing, and the Bing index behind Microsoft Copilot answers", followsRobots: true },
  { token: "DuckDuckBot", operator: "DuckDuckGo", purpose: "search", use: "DuckDuckGo search results", followsRobots: true },
  { token: "Applebot", operator: "Apple", purpose: "search", use: "Search in Safari, Spotlight and Siri", followsRobots: true },
  { token: "OAI-SearchBot", operator: "OpenAI", purpose: "search", use: "Appearing in ChatGPT search answers", followsRobots: true },
  { token: "Claude-SearchBot", operator: "Anthropic", purpose: "search", use: "Claude's search answers", followsRobots: true },
  { token: "PerplexityBot", operator: "Perplexity", purpose: "search", use: "Appearing in Perplexity answers", followsRobots: true },
  { token: "ChatGPT-User", operator: "OpenAI", purpose: "user_fetch", use: "A ChatGPT user asking it to open a page", followsRobots: false },
  { token: "Claude-User", operator: "Anthropic", purpose: "user_fetch", use: "A Claude user asking it to open a page", followsRobots: true },
  { token: "Perplexity-User", operator: "Perplexity", purpose: "user_fetch", use: "A Perplexity user asking it to open a page", followsRobots: false },
  { token: "DuckAssistBot", operator: "DuckDuckGo", purpose: "user_fetch", use: "DuckDuckGo's AI-assisted answers", followsRobots: true },
  { token: "GPTBot", operator: "OpenAI", purpose: "training", use: "Training OpenAI's models", followsRobots: true },
  { token: "ClaudeBot", operator: "Anthropic", purpose: "training", use: "Training Anthropic's models", followsRobots: true },
  { token: "Google-Extended", operator: "Google", purpose: "training", use: "Gemini model training and grounding (a token, not a crawler; Search is unaffected)", followsRobots: true },
  { token: "Applebot-Extended", operator: "Apple", purpose: "training", use: "Apple's foundation model training (a token, not a crawler; search is unaffected)", followsRobots: true },
  { token: "CCBot", operator: "Common Crawl", purpose: "training", use: "Common Crawl's open dataset, widely used for training", followsRobots: true },
];

