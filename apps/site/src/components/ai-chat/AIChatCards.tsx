import type { AiBookingDraft, AiChatCard } from '@arcade/contracts';
import { formatMoney } from '../../money';

function clockLabel(clock: string) {
  const [hourText, minute] = clock.split(':');
  const hour = Number(hourText);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${minute}${suffix}`;
}

export function AIChatCards({
  cards,
  draft,
  pending,
  onChooseVenue,
  onChoosePackage,
  onChooseSlot,
  onEdit,
  onContinue,
}: {
  cards: AiChatCard[];
  draft: AiBookingDraft;
  pending: boolean;
  onChooseVenue: (venueId: string, name: string) => void;
  onChoosePackage: (packageCode: string, name: string) => void;
  onChooseSlot: (clock: string) => void;
  onEdit: () => void;
  onContinue: () => void;
}) {
  const canContinue = Boolean(draft.venueId && draft.packageCode && draft.guestCount && draft.date && draft.clock);
  if (cards.length === 0 && !canContinue && !draft.venueId) return null;

  return (
    <div className="space-y-3">
      {cards.map((card, index) => {
        if (card.type === 'venues') {
          return (
            <div key={`venues-${index}`} className="space-y-2">
              {card.venues.map((venue) => (
                <article key={venue.id} className="rounded-2xl border border-line bg-void p-3">
                  <h3 className="text-sm font-semibold">{venue.name}</h3>
                  <p className="text-xs text-muted">{venue.mall}, {venue.city}</p>
                  <p className="mt-1 text-xs text-muted">{venue.address}</p>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => onChooseVenue(venue.id, venue.name)}
                    className="mt-2 rounded-full bg-violet px-3 py-1 text-xs text-white disabled:opacity-50"
                  >
                    Choose venue
                  </button>
                </article>
              ))}
            </div>
          );
        }
        if (card.type === 'packages') {
          return (
            <div key={`packages-${index}`} className="space-y-2">
              {card.packages.map((pack) => (
                <article key={pack.code} className="rounded-2xl border border-line bg-void p-3">
                  <h3 className="text-sm font-semibold">{pack.name}</h3>
                  <p className="text-xs text-muted">{pack.description}</p>
                  <p className="mt-1 text-xs">{formatMoney(pack.pricePerPersonCents, pack.currency)} per guest · {pack.minGuests}–{pack.maxGuests} guests</p>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => onChoosePackage(pack.code, pack.name)}
                    className="mt-2 rounded-full bg-violet px-3 py-1 text-xs text-white disabled:opacity-50"
                  >
                    Choose package
                  </button>
                </article>
              ))}
            </div>
          );
        }
        if (card.type === 'slots') {
          return (
            <div key={`slots-${index}`} className="rounded-2xl border border-line bg-void p-3">
              <p className="text-xs text-muted">Available start times on {card.date}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {card.slots.map((slot) => (
                  <button
                    key={slot.clock}
                    type="button"
                    disabled={pending || slot.state !== 'AVAILABLE'}
                    onClick={() => onChooseSlot(slot.clock)}
                    className="rounded-full border border-line px-3 py-1 text-xs disabled:opacity-40"
                  >
                    {clockLabel(slot.clock)} · {slot.state === 'AVAILABLE' ? 'Available' : slot.state.replaceAll('_', ' ').toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
          );
        }
        if (card.type === 'price') {
          return (
            <article key={`price-${index}`} className="rounded-2xl border border-line bg-void p-3">
              <p className="text-xs text-muted">Live party total</p>
              <p className="text-lg font-semibold">{formatMoney(card.amountCents, card.currency)}</p>
              <p className="text-xs text-muted">
                {[card.venueName, card.packageName, card.guestCount ? `${card.guestCount} guests` : '', card.date, card.clock ? clockLabel(card.clock) : '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </article>
          );
        }
        return (
          <div key={`games-${index}`} className="space-y-2">
            {card.games.map((game) => (
              <article key={game.id} className="rounded-2xl border border-line bg-void p-3">
                <h3 className="text-sm font-semibold">{game.name}</h3>
                <p className="text-xs text-muted">
                  {game.quoteCents && game.currency
                    ? `${formatMoney(game.quoteCents, game.currency)} for ${game.durationMinutes} minutes`
                    : game.pricePerHourCents != null && game.currency
                      ? `${formatMoney(game.pricePerHourCents, game.currency)} per hour`
                      : game.status}
                </p>
                <p className="mt-1 text-xs text-muted">Book this machine from the Book page.</p>
              </article>
            ))}
          </div>
        );
      })}
      {(canContinue || draft.venueId) && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} onClick={onEdit} className="rounded-full border border-line px-3 py-1.5 text-xs disabled:opacity-50">
            Edit details
          </button>
          <button
            type="button"
            disabled={pending || !canContinue}
            onClick={onContinue}
            className="rounded-full bg-mint px-3 py-1.5 text-xs text-mint-ink disabled:opacity-50"
          >
            Continue to booking
          </button>
        </div>
      )}
    </div>
  );
}
