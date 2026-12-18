import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { PartyType } from '@arcade/contracts';
import { api } from '../api';
import { PartyReservation } from './PartyReservation';
import { PublicReviews } from './PublicReviews';

export function PartiesPage() {
  const { code } = useParams();
  const [parties, setParties] = useState<PartyType[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<PartyType[]>('/api/catalog/party-types')
      .then(setParties)
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="text-muted">Loading parties…</p>;
  if (error) return <p className="text-danger">{error}</p>;

  const selected = code ? parties.find((party) => party.code === code) : undefined;
  if (code && !selected) return <p>That party is not available.</p>;

  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-3">
        {parties.map((party) => (
          <Link
            key={party.id}
            to={`/parties/${party.code}`}
            className={`rounded-full px-4 py-2 text-sm ${party.code === code ? 'bg-mint text-mint-ink' : 'border border-line hover:border-mint'}`}
          >
            {party.title}
          </Link>
        ))}
      </div>
      {selected ? (
        <>
          <PublicReviews packageCode={selected.code} />
          <PartyReservation partyCode={selected.code} />
        </>
      ) : <p className="text-muted">Choose a party to start the booking.</p>}
    </div>
  );
}
