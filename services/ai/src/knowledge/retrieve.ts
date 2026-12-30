import { fetchServiceData } from '../adapters/http';
import { matchFaqs, type FaqArticle } from './faqs';

export type LiveFacts = {
  loaded: boolean;
  packages: unknown;
  inclusions: unknown;
  bookingRules: unknown;
  venues: unknown;
  machines: unknown;
  partyTypes: unknown;
  offers: unknown;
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
    return `${faqText}\n\nLive catalog facts: unavailable. Do not invent prices, venue details, or policies.`;
  }
  return [
    faqText,
    'Live catalog facts (authoritative; do not contradict):',
    `Package templates: ${summarize(bundle.live.packages)}`,
    `Inclusions: ${summarize(bundle.live.inclusions)}`,
    `Booking rules: ${summarize(bundle.live.bookingRules)}`,
    `Venues: ${summarize(bundle.live.venues)}`,
    `Machines: ${summarize(bundle.live.machines)}`,
    `Party types: ${summarize(bundle.live.partyTypes)}`,
    `Public offers: ${summarize(bundle.live.offers)}`,
  ].join('\n\n');
}

export function createKnowledgeRetriever(catalogUrl: string, bookingUrl: string): KnowledgeRetriever {
  return {
    async retrieve(query: string) {
      const faqs = matchFaqs(query);
      const results = await Promise.allSettled([
        fetchServiceData(`${catalogUrl}/v1/package-templates`),
        fetchServiceData(`${catalogUrl}/v1/inclusions`),
        fetchServiceData(`${catalogUrl}/v1/booking-rules`),
        fetchServiceData(`${catalogUrl}/v1/venues`),
        fetchServiceData(`${catalogUrl}/v1/machines`),
        fetchServiceData(`${catalogUrl}/v1/party-types`),
        fetchServiceData(`${bookingUrl}/v1/offers`),
      ]);
      const value = (index: number) => results[index]?.status === 'fulfilled' ? results[index].value : null;
      const loaded = results.some((result) => result.status === 'fulfilled');
      return {
        faqs,
        live: {
          loaded,
          packages: value(0),
          inclusions: value(1),
          bookingRules: value(2),
          venues: value(3),
          machines: value(4),
          partyTypes: value(5),
          offers: value(6),
        },
      };
    },
  };
}
