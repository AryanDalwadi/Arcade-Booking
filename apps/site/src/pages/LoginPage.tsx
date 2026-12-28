import { useNavigate, useSearchParams } from 'react-router-dom';
import { OtpAuthForm } from '../components/OtpAuthForm';

export function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/account/bookings';

  return (
    <div className="mx-auto max-w-md rounded-3xl border border-line bg-panel p-6">
      <OtpAuthForm onSuccess={() => navigate(next)} />
    </div>
  );
}
