const cardLike = /\b(?:\d[ -]*?){13,19}\b/g;

export function sanitizeCustomerText(value: string, maxChars: number): string {
  return value.replace(/\u0000/g, '').trim().slice(0, maxChars);
}

export function redactSensitive(value: string): string {
  return value.replace(cardLike, '[redacted-number]');
}

export function conversationTitle(message: string): string {
  const compact = message.replace(/\s+/g, ' ').trim();
  return compact.length <= 60 ? compact : `${compact.slice(0, 57)}...`;
}
