import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { AIChatWidget } from './components/ai-chat/AIChatWidget';
import { PartyDraftProvider } from './partyDraftContext';
import { AccountPage } from './pages/AccountPage';
import { BookingVisitPage } from './pages/BookingVisitPage';
import { ReceiptPage } from './pages/ReceiptPage';
import { BookPage } from './pages/BookPage';
import { GamesPage } from './pages/GamesPage';
import { HomePage } from './pages/HomePage';
import { LocationsPage } from './pages/LocationsPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { PartiesPage } from './pages/PartiesPage';
import { RewardsPage } from './pages/RewardsPage';
import { VenuePage } from './pages/VenuePage';
import { Shell } from './Shell';

export default function App() {
  return (
    <AuthProvider>
      <PartyDraftProvider>
      <AIChatWidget />
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<HomePage />} />
          <Route path="locations" element={<LocationsPage />} />
          <Route path="locations/:slug" element={<VenuePage />} />
          <Route path="parties" element={<PartiesPage />} />
          <Route path="parties/:code" element={<PartiesPage />} />
          <Route path="games" element={<GamesPage />} />
          <Route path="book" element={<BookPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="account/bookings" element={<RequireAuth><AccountPage /></RequireAuth>} />
          <Route path="account/bookings/:id" element={<RequireAuth><BookingVisitPage /></RequireAuth>} />
          <Route path="account/bookings/:id/receipts/:documentNumber" element={<RequireAuth><ReceiptPage /></RequireAuth>} />
          <Route path="account/rewards" element={<RequireAuth next="/account/rewards"><RewardsPage /></RequireAuth>} />
          <Route path="account/profile" element={<RequireAuth next="/account/profile"><ProfilePage /></RequireAuth>} />
        </Route>
      </Routes>
      </PartyDraftProvider>
    </AuthProvider>
  );
}

function RequireAuth({ children, next = '/account/bookings' }: { children: ReactNode; next?: string }) {
  const { user } = useAuth();
  if (!user) return <Navigate to={`/login?next=${next}`} replace />;
  return children;
}
