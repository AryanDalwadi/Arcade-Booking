export type FaqArticle = {
  id: string;
  title: string;
  keywords: string[];
  body: string;
};

export const faqArticles: FaqArticle[] = [
  {
    id: 'booking-overview',
    title: 'How arcade booking works',
    keywords: ['book', 'booking', 'how', 'work', 'reserve', 'lane', 'machine', 'party'],
    body: 'Neon Arcade has two booking types. Machine booking: open Book, choose the Machine tab, pick a machine, start time, and duration of 30, 60, 90, or 120 minutes, review the live total, sign in with a 10-digit Indian mobile OTP if needed, then pay. Party booking uses a stepper: Location, Package, Guests, Date and Time, Extras, Details, Review, Pay. Party start times are 11:00, 15:00, and 19:00. A short hold is placed on the chosen party slot while the customer reviews and pays.',
  },
  {
    id: 'birthday-party',
    title: 'How to book a birthday party',
    keywords: ['birthday', 'party', 'book', 'celebration'],
    body: 'Open Parties or Book, choose the birthday party type, then follow Location, Package, Guests, Date and Time, Extras, Details, Review, and Pay. Sign in with mobile OTP before claiming the hold and paying. Package prices, guest limits, and inclusions come from the live catalog for the chosen venue.',
  },
  {
    id: 'packages',
    title: 'Party packages',
    keywords: ['package', 'packages', 'lite', 'classic', 'premium', 'included', 'inclusion'],
    body: 'Party packages commonly include Lite, Classic, and Premium, but names, prices, guest limits, duration, and inclusions are loaded from the live catalog and can differ by venue. Always use the retrieved package facts rather than assumed prices.',
  },
  {
    id: 'payments',
    title: 'Payment methods',
    keywords: ['pay', 'payment', 'razorpay', 'checkout', 'card', 'upi'],
    body: 'Customers pay online through Razorpay Checkout after a booking is created. If Razorpay keys are not configured, local setups use simulated checkout. Failed or closed checkout can be retried while the booking is still pending. Do not promise a specific card, UPI, or wallet method.',
  },
  {
    id: 'cancellation',
    title: 'Cancellation and rescheduling',
    keywords: ['cancel', 'cancellation', 'refund', 'reschedule', 'policy'],
    body: 'Customers can request cancellation or reschedule from My bookings after signing in. Cutoff hours, fees, and the refund policy text come from live booking rules. Quote those live values. Do not invent a refund window.',
  },
  {
    id: 'account',
    title: 'Sign in and account',
    keywords: ['login', 'sign', 'otp', 'account', 'profile', 'mobile'],
    body: 'Customers sign in or register with a 10-digit Indian mobile number and OTP. After login they can view My bookings, Rewards, and Profile. Existing email and password accounts can still sign in as a fallback.',
  },
  {
    id: 'loyalty',
    title: 'Loyalty points and promotions',
    keywords: ['loyalty', 'points', 'reward', 'rewards', 'promotion', 'coupon', 'offer'],
    body: 'Customers earn loyalty points from bookings and can view points, tiers, and history on the Rewards page after signing in. Party checkout can redeem points. Machine checkout does not offer loyalty redemption. Public promotions may appear on Book. Coupon codes are entered at checkout. Do not invent point values or discount amounts.',
  },
  {
    id: 'contact',
    title: 'Contact and support',
    keywords: ['contact', 'support', 'help', 'phone', 'email', 'call'],
    body: 'There is no central support inbox in the product. Customers should use the phone, email, and address listed for the venue on the Locations page. If venue contact details are not in the retrieved facts, ask the customer to open Locations and choose the venue.',
  },
  {
    id: 'website',
    title: 'Website guide',
    keywords: ['website', 'page', 'where', 'find', 'navigate', 'games', 'locations'],
    body: 'Home shows venue highlights. Games lists machines and hourly prices. Locations lists venues. Parties shows party types. Book starts a machine or party booking. After login, My bookings, Rewards, and Profile are under the account menu.',
  },
];

export function matchFaqs(query: string, limit = 4): FaqArticle[] {
  const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2);
  const scored = faqArticles.map((article) => {
    const haystack = `${article.title} ${article.keywords.join(' ')} ${article.body}`.toLowerCase();
    const score = tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0)
      + article.keywords.reduce((total, keyword) => total + (query.toLowerCase().includes(keyword) ? 2 : 0), 0);
    return { article, score };
  }).filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);
  return (scored.length > 0 ? scored : faqArticles.slice(0, limit).map((article) => ({ article, score: 0 })))
    .slice(0, limit)
    .map((item) => item.article);
}
