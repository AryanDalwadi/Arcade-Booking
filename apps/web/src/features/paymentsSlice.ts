import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type { ApiSuccess, CheckoutOrder, ConfirmRazorpayPaymentRequest, NotificationDelivery } from '@arcade/contracts';
import { ApiError, api } from '../api';
import { logout } from './authSlice';

type WireDelivery = NotificationDelivery & {
  event_id?: string;
  event_type?: string;
  created_at?: string;
};

function normalizeDelivery(row: WireDelivery): NotificationDelivery {
  return {
    id: String(row.id),
    eventId: String(row.eventId ?? row.event_id),
    eventType: String(row.eventType ?? row.event_type),
    channel: String(row.channel),
    recipient: String(row.recipient),
    status: row.status,
    payload: row.payload,
    createdAt: row.createdAt ?? (row.created_at ? new Date(row.created_at).toISOString() : undefined),
  };
}

export type DeliveryQuery = {
  email: string;
  status: string;
  from: string;
  to: string;
  page: number;
  pageSize: number;
};

type DeliveryPage = {
  items: NotificationDelivery[];
  total: number;
  page: number;
  pageSize: number;
};

type PaymentsState = {
  payingBookingId: string | null;
  payError: string | null;
  deliveries: NotificationDelivery[];
  deliveriesTotal: number;
  deliveriesStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
  deliveriesError: string | null;
};

const initialState: PaymentsState = {
  payingBookingId: null,
  payError: null,
  deliveries: [],
  deliveriesTotal: 0,
  deliveriesStatus: 'idle',
  deliveriesError: null,
};

export const createCheckoutOrder = createAsyncThunk<CheckoutOrder, string>(
  'payments/createCheckoutOrder',
  async (bookingId) => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const response = await api<ApiSuccess<CheckoutOrder>>('/api/payment/orders', {
          method: 'POST',
          body: JSON.stringify({ bookingId }),
        });
        return response.data;
      } catch (error) {
        lastError = error;
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Checkout is still preparing. Try Pay now again in a few seconds.');
  },
);

export const simulateCheckout = createAsyncThunk<void, { bookingId: string; outcome: 'SUCCEED' | 'FAIL' }>(
  'payments/simulateCheckout',
  async ({ bookingId, outcome }) => {
    await api(`/api/payment/orders/${bookingId}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ outcome }),
    });
  },
);

export const confirmRazorpayCheckout = createAsyncThunk<void, { bookingId: string } & ConfirmRazorpayPaymentRequest>(
  'payments/confirmRazorpayCheckout',
  async ({ bookingId, ...body }) => {
    await api(`/api/payment/orders/${bookingId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
);

export const syncPaidBooking = createAsyncThunk<{ bookingId: string; alreadyPaid: boolean }, string>(
  'payments/syncPaidBooking',
  async (bookingId) => {
    try {
      const payment = await api<ApiSuccess<{ status?: string }>>(`/api/payment/payments/by-booking/${bookingId}`);
      if (payment.data?.status !== 'COMPLETED') return { bookingId, alreadyPaid: false };
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
        return { bookingId, alreadyPaid: false };
      }
      throw error;
    }
    const order = await api<ApiSuccess<CheckoutOrder>>('/api/payment/orders', {
      method: 'POST',
      body: JSON.stringify({ bookingId }),
    });
    return { bookingId, alreadyPaid: Boolean(order.data.alreadyPaid) };
  },
);

export const fetchDeliveries = createAsyncThunk<DeliveryPage, DeliveryQuery>(
  'payments/fetchDeliveries',
  async (query) => {
    const params = new URLSearchParams({
      page: String(query.page),
      pageSize: String(query.pageSize),
    });
    if (query.email.trim()) params.set('email', query.email.trim());
    if (query.status && query.status !== 'ALL') params.set('status', query.status);
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    const response = await api<ApiSuccess<{ items: WireDelivery[]; total: number; page: number; pageSize: number }>>(
      `/api/notification/deliveries?${params.toString()}`,
    );
    return {
      items: response.data.items.map(normalizeDelivery),
      total: response.data.total,
      page: response.data.page,
      pageSize: response.data.pageSize,
    };
  },
);

const paymentsSlice = createSlice({
  name: 'payments',
  initialState,
  reducers: {
    clearPayError(state) {
      state.payError = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(createCheckoutOrder.pending, (state, action) => {
        state.payingBookingId = action.meta.arg;
        state.payError = null;
      })
      .addCase(createCheckoutOrder.fulfilled, (state) => {
        state.payingBookingId = null;
      })
      .addCase(createCheckoutOrder.rejected, (state, action) => {
        state.payingBookingId = null;
        state.payError = action.error.message ?? 'Could not start checkout';
      })
      .addCase(simulateCheckout.rejected, (state, action) => {
        state.payError = action.error.message ?? 'Simulated capture failed';
      })
      .addCase(confirmRazorpayCheckout.rejected, (state, action) => {
        state.payError = action.error.message ?? 'Could not confirm Razorpay payment';
      })
      .addCase(fetchDeliveries.pending, (state) => {
        state.deliveriesStatus = 'loading';
        state.deliveriesError = null;
      })
      .addCase(fetchDeliveries.fulfilled, (state, action) => {
        state.deliveriesStatus = 'succeeded';
        state.deliveries = action.payload.items;
        state.deliveriesTotal = action.payload.total;
      })
      .addCase(fetchDeliveries.rejected, (state, action) => {
        state.deliveriesStatus = 'failed';
        state.deliveriesError = action.error.message ?? 'Could not load deliveries';
      })
      .addCase(logout, () => initialState);
  },
});

export const { clearPayError } = paymentsSlice.actions;
export default paymentsSlice.reducer;
