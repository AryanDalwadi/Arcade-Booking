import { fetchServiceData } from '../adapters/http';
import { matchFaqs, type FaqArticle } from './faqs';

export type LiveFacts = {
  loaded: boolean;
  bookingRules: unknown;
};

export type KnowledgeBundle = {
  faqs: FaqArticle[];
  live: LiveFacts;
};

export type KnowledgeRetriever = {
  retrieve(query: string): Promise<KnowledgeBundle>;
};

function summarize(value: unknown, limit = 3500): string {
  try {
    const text = JSON.stringify(value);
    return text.length <= limit ? text : `${text.slice(0, limit)}...`;
  } catch {
    return 'unavailable';
  }
}

export function formatKnowledge(bundle: KnowledgeBundle): string {
  const faqText = bundle.faqs.map((faq) => `FAQ: ${faq.title}\n${faq.body}`).join('\n\n');
  if (!bundle.live.loaded) {
    return `${faqText}\n\nLive booking rules: unavailable. Use tools for venue, package, slot, and price facts. Do not invent policies.`;
  }
  return [
    faqText,
    'Live booking rules (authoritative; do not contradict):',
    summarize(bundle.live.bookingRules),
    'Use tools for live venue, package, game, availability, and price facts. Do not invent those values.',
  ].join('\n\n');
}

export function createKnowledgeRetriever(catalogUrl: string, _bookingUrl: string): KnowledgeRetriever {
  return {
    async retrieve(query: string) {
      const faqs = matchFaqs(query);
      try {
        const bookingRules = await fetchServiceData(`${catalogUrl}/v1/booking-rules`);
        return { faqs, live: { loaded: true, bookingRules } };
      } catch {
        return { faqs, live: { loaded: false, bookingRules: null } };
      }
    },
  };
}
