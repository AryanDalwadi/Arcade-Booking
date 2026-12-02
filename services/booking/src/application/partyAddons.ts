export type AddonPricingModel = 'FIXED' | 'PER_GUEST' | 'PER_UNIT';

export type AddonSizeInput = { id: string; name: string; priceCents: number; active: boolean; stockQty?: number | null };
export type AddonToppingInput = { id: string; name: string; priceCents: number; maxQty: number; active: boolean; stockQty?: number | null };

export type AddonOfferInput = {
  id: string;
  name: string;
  pricingModel: AddonPricingModel;
  unitPriceCents: number;
  minQty: number;
  maxQty: number;
  cutoffHours: number;
  active: boolean;
  stockQty: number | null;
  currency: string;
  sizes?: AddonSizeInput[];
  toppings?: AddonToppingInput[];
};

export type AddonSelection = {
  addonId: string;
  quantity: number;
  sizeId?: string;
  toppings?: Array<{ toppingId: string; quantity: number }>;
};

export type QuotedAddonLine = {
  addonId: string;
  lineKey: string;
  name: string;
  pricingModel: AddonPricingModel;
  unitPriceCents: number;
  quantity: number;
  guestCount: number;
  lineTotalCents: number;
  currency: string;
  toppings: Array<{ key: string; quantity: number }>;
};

export type AddonAvailability = {
  addonId: string;
  remaining: number | null;
  reason: string | null;
  sizes: Array<{ sizeId: string; remaining: number | null; reason: string | null }>;
  toppings: Array<{ toppingId: string; remaining: number | null; reason: string | null }>;
};

export type AddonQuoteError = { ok: false; status: number; code: string; message: string };
export type AddonQuoteSuccess = { ok: true; lines: QuotedAddonLine[]; offers: AddonAvailability[] };

const hourMs = 60 * 60 * 1000;

export function quoteAddons(input: {
  guestCount: number;
  startAt: Date;
  now: Date;
  selections: AddonSelection[];
  offers: AddonOfferInput[];
  reserved: ReadonlyMap<string, number>;
  reservedSizes?: ReadonlyMap<string, number>;
  reservedToppings?: ReadonlyMap<string, number>;
}): AddonQuoteSuccess | AddonQuoteError {
  const keys = input.selections.map((item) => `${item.addonId}:${item.sizeId ?? ''}`);
  if (new Set(keys).size !== keys.length) {
    return { ok: false, status: 400, code: 'ADDON_DUPLICATE', message: 'Each size can be chosen once' };
  }
  const askedByAddon = new Map<string, number>();
  for (const selection of input.selections) {
    askedByAddon.set(selection.addonId, (askedByAddon.get(selection.addonId) ?? 0) + selection.quantity);
  }
  const offers = input.offers.map((offer) => availabilityFor(
    offer,
    input.reserved,
    input.reservedSizes ?? new Map(),
    input.reservedToppings ?? new Map(),
    input.startAt,
    input.now,
  ));
  const lines: QuotedAddonLine[] = [];
  for (const selection of input.selections) {
    const offer = input.offers.find((item) => item.id === selection.addonId);
    if (!offer || !offer.active) {
      return { ok: false, status: 422, code: 'ADDON_UNAVAILABLE', message: 'That add-on is not offered for this party' };
    }
    if (input.startAt.getTime() - input.now.getTime() < offer.cutoffHours * hourMs) {
      return { ok: false, status: 422, code: 'ADDON_CUTOFF', message: `${offer.name} needs more notice before the party` };
    }
    const quantityError = quantityProblem(offer, selection.quantity);
    if (quantityError) return quantityError;
    const sized = sizedOffer(offer, selection.sizeId);
    if (!sized.ok) return sized.error;
    const extras = selectedToppings(offer, selection.toppings ?? [], input.reservedToppings ?? new Map(), askedToppings(input.selections, input.offers));
    if (!extras.ok) return extras.error;
    const reserved = input.reserved.get(offer.id) ?? 0;
    const asked = askedByAddon.get(offer.id) ?? selection.quantity;
    if (offer.stockQty !== null && reserved + asked > offer.stockQty) {
      return { ok: false, status: 409, code: 'ADDON_OUT_OF_STOCK', message: `${offer.name} does not have enough left for that day` };
    }
    if (sized.stockQty !== null && (input.reservedSizes?.get(sized.sizeId) ?? 0) + selection.quantity > sized.stockQty) {
      return { ok: false, status: 409, code: 'ADDON_OUT_OF_STOCK', message: `${sized.name} does not have enough left for that day` };
    }
    const quantity = offer.pricingModel === 'PER_GUEST' ? 1 : selection.quantity;
    const baseCents = offer.pricingModel === 'PER_GUEST'
      ? sized.unitPriceCents * input.guestCount
      : sized.unitPriceCents * quantity;
    const toppingCents = extras.toppings.reduce((sum, topping) => sum + topping.priceCents * topping.quantity, 0);
    const toppingLabel = extras.toppings.map((topping) => `${topping.name} × ${topping.quantity}`).join(', ');
    lines.push({
      addonId: offer.id,
      lineKey: selection.sizeId ?? offer.id,
      name: toppingLabel ? `${sized.name} + ${toppingLabel}` : sized.name,
      pricingModel: offer.pricingModel,
      unitPriceCents: sized.unitPriceCents,
      quantity,
      guestCount: input.guestCount,
      lineTotalCents: baseCents + toppingCents,
      currency: offer.currency,
      toppings: extras.toppings.map((topping) => ({ key: toppingKey(topping.name), quantity: topping.quantity })),
    });
  }
  return { ok: true, lines, offers };
}

function availabilityFor(
  offer: AddonOfferInput,
  reserved: ReadonlyMap<string, number>,
  reservedSizes: ReadonlyMap<string, number>,
  reservedToppings: ReadonlyMap<string, number>,
  startAt: Date,
  now: Date,
): AddonAvailability {
  const used = reserved.get(offer.id) ?? 0;
  const remaining = offer.stockQty === null ? null : Math.max(0, offer.stockQty - used);
  const sizes = (offer.sizes ?? []).filter((size) => size.active).map((size) => {
    if (size.stockQty == null) return { sizeId: size.id, remaining: null, reason: null };
    const left = Math.max(0, size.stockQty - (reservedSizes.get(size.id) ?? 0));
    return { sizeId: size.id, remaining: left, reason: left === 0 ? 'Out of stock' : null };
  });
  const toppings = (offer.toppings ?? []).filter((topping) => topping.active).map((topping) => {
    if (topping.stockQty == null) return { toppingId: topping.id, remaining: null, reason: null };
    const left = Math.max(0, topping.stockQty - (reservedToppings.get(toppingKey(topping.name)) ?? 0));
    return { toppingId: topping.id, remaining: left, reason: left === 0 ? 'Out of stock' : null };
  });
  const base = { addonId: offer.id, remaining, sizes, toppings };
  if (!offer.active) return { ...base, reason: 'Unavailable' };
  if (startAt.getTime() - now.getTime() < offer.cutoffHours * hourMs) {
    return { ...base, reason: 'Too close to the party to add this' };
  }
  if (remaining === 0) return { ...base, reason: 'Out of stock' };
  return { ...base, reason: null };
}

function sizedOffer(offer: AddonOfferInput, sizeId: string | undefined):
  { ok: true; name: string; unitPriceCents: number; sizeId: string; stockQty: number | null } | { ok: false; error: AddonQuoteError } {
  const sizes = (offer.sizes ?? []).filter((size) => size.active);
  if (sizes.length === 0) {
    if (sizeId) return { ok: false, error: { ok: false, status: 422, code: 'ADDON_SIZE', message: `${offer.name} does not have that size` } };
    return { ok: true, name: offer.name, unitPriceCents: offer.unitPriceCents, sizeId: '', stockQty: null };
  }
  const size = sizes.find((item) => item.id === sizeId);
  if (!size) return { ok: false, error: { ok: false, status: 422, code: 'ADDON_SIZE', message: `Choose a size for ${offer.name}` } };
  return { ok: true, name: `${offer.name} — ${size.name}`, unitPriceCents: size.priceCents, sizeId: size.id, stockQty: size.stockQty ?? null };
}

function selectedToppings(
  offer: AddonOfferInput,
  chosen: Array<{ toppingId: string; quantity: number }>,
  reserved: ReadonlyMap<string, number>,
  asked: ReadonlyMap<string, number>,
):
  { ok: true; toppings: Array<{ name: string; priceCents: number; quantity: number }> } | { ok: false; error: AddonQuoteError } {
  const available = new Map((offer.toppings ?? []).filter((item) => item.active).map((item) => [item.id, item]));
  const toppings: Array<{ name: string; priceCents: number; quantity: number }> = [];
  for (const choice of chosen) {
    const topping = available.get(choice.toppingId);
    if (!topping) {
      return { ok: false, error: { ok: false, status: 422, code: 'ADDON_TOPPING', message: `${offer.name} does not include that topping` } };
    }
    if (choice.quantity > topping.maxQty) {
      return { ok: false, error: { ok: false, status: 422, code: 'ADDON_TOPPING', message: `${topping.name} can be added up to ${topping.maxQty} times` } };
    }
    const key = toppingKey(topping.name);
    if (topping.stockQty != null && (reserved.get(key) ?? 0) + (asked.get(key) ?? choice.quantity) > topping.stockQty) {
      return { ok: false, error: { ok: false, status: 409, code: 'ADDON_OUT_OF_STOCK', message: `${topping.name} does not have enough left for that day` } };
    }
    toppings.push({ name: topping.name, priceCents: topping.priceCents, quantity: choice.quantity });
  }
  return { ok: true, toppings };
}

function askedToppings(selections: AddonSelection[], offers: AddonOfferInput[]) {
  const asked = new Map<string, number>();
  for (const selection of selections) {
    const offer = offers.find((item) => item.id === selection.addonId);
    if (!offer) continue;
    for (const choice of selection.toppings ?? []) {
      const topping = (offer.toppings ?? []).find((item) => item.id === choice.toppingId);
      if (!topping) continue;
      const key = toppingKey(topping.name);
      asked.set(key, (asked.get(key) ?? 0) + choice.quantity);
    }
  }
  return asked;
}

function toppingKey(name: string) {
  return name.trim().toLowerCase();
}

function quantityProblem(offer: AddonOfferInput, quantity: number): AddonQuoteError | null {
  if ((offer.sizes ?? []).some((size) => size.active)) {
    const max = offer.pricingModel === 'PER_UNIT' ? offer.maxQty : 20;
    if (quantity < 1 || quantity > max) {
      return { ok: false, status: 422, code: 'ADDON_QUANTITY', message: `${offer.name} must be between 1 and ${max}` };
    }
    return null;
  }
  if (offer.pricingModel === 'FIXED' && quantity !== 1) {
    return { ok: false, status: 422, code: 'ADDON_QUANTITY', message: `${offer.name} is once per booking` };
  }
  if (offer.pricingModel === 'PER_GUEST' && quantity !== 1) {
    return { ok: false, status: 422, code: 'ADDON_QUANTITY', message: `${offer.name} applies to every guest` };
  }
  if (offer.pricingModel === 'PER_UNIT' && (quantity < offer.minQty || quantity > offer.maxQty)) {
    return { ok: false, status: 422, code: 'ADDON_QUANTITY', message: `${offer.name} must be between ${offer.minQty} and ${offer.maxQty}` };
  }
  return null;
}
