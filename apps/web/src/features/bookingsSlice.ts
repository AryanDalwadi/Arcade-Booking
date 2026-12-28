import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type { ApiSuccess, Booking, CreateBookingRequest } from '@arcade/contracts';
import { ApiError, api } from '../api';
import { logout } from './authSlice';
import { readTaxSnapshot } from '../components/TaxBreakdown';

type BookingState = {
  bookings: BookingListItem[];
  listStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
  createStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
  mutationStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
  listError: string | null;
  createError: string | null;
  mutationError: string | null;
};

const initialState: BookingState = {
  bookings: [],
  listStatus: 'idle',
  createStatus: 'idle',
  mutationStatus: 'idle',
  listError: null,
  createError: null,
  mutationError: null,
};

export type BookingAddonLine = {
  addonId: string;
  name: string;
  quantity: number;
  lineTotalCents: number;
  currency: string;
};

export type BookingListItem = Omit<Booking, 'machineId' | 'couponCode'> & {
  machineId: string | null;
  venueId: string | null;
  packageCode: string | null;
  guestCount: number | null;
  paymentStatus?: 'PENDING' | 'COMPLETED' | 'FAILED';
  packageCents: number;
  couponCode: string | null;
  couponDiscountCents: number;
  promotionDiscountCents: number;
  loyaltyPoints: number;
  loyaltyDiscountCents: number;
  taxSnapshot?: import('@arcade/contracts').TaxSnapshot | null;
  addons?: BookingAddonLine[];
  cancellationId?: string | null;
  cancellationStatus?: string | null;
  cancellationReason?: string | null;
  cancellationRefundCents?: number | null;
  cancellationCurrency?: string | null;
  bookingNumber?: string | null;
  billNumber?: string | null;
};

type BookingWire = Partial<BookingListItem> & {
  user_id?: string;
  machine_id?: string | null;
  venue_id?: string | null;
  package_code?: string | null;
  guest_count?: number | null;
  start_at?: string;
  duration_minutes?: number;
  amount_cents?: number;
  created_at?: string;
  payment_status?: string;
  package_cents?: number;
  packageCents?: number;
  coupon_code?: string | null;
  couponCode?: string | null;
  coupon_discount_cents?: number;
  couponDiscountCents?: number;
  promotion_discount_cents?: number;
  promotionDiscountCents?: number;
  loyalty_points?: number;
  loyaltyPoints?: number;
  loyalty_discount_cents?: number;
  loyaltyDiscountCents?: number;
  tax_snapshot?: unknown;
  taxSnapshot?: unknown;
  addons?: BookingAddonLine[];
  booking_number?: string | null;
  billNumber?: string | null;
  bill_number?: string | null;
};

function paymentStatusOf(value: string | undefined): BookingListItem['paymentStatus'] {
  if (value === 'PENDING' || value === 'COMPLETED' || value === 'FAILED') return value;
  return undefined;
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  return value;
}

function normalizeBooking(value: BookingWire): BookingListItem {
  const guestCount = value.guestCount ?? value.guest_count;
  return {
    id: String(value.id),
    userId: String(value.userId ?? value.user_id),
    machineId: textOrNull(value.machineId ?? value.machine_id),
    venueId: textOrNull(value.venueId ?? value.venue_id),
    packageCode: textOrNull(value.packageCode ?? value.package_code),
    guestCount: guestCount == null ? null : Number(guestCount),
    startAt: new Date(String(value.startAt ?? value.start_at)).toISOString(),
    durationMinutes: Number(value.durationMinutes ?? value.duration_minutes),
    amountCents: Number(value.amountCents ?? value.amount_cents),
    currency: String(value.currency),
    status: value.status as Booking['status'],
    paymentStatus: paymentStatusOf(value.paymentStatus ?? value.payment_status),
    packageCents: Number(value.packageCents ?? value.package_cents ?? 0),
    couponCode: textOrNull(value.couponCode ?? value.coupon_code),
    couponDiscountCents: Number(value.couponDiscountCents ?? value.coupon_discount_cents ?? 0),
    promotionDiscountCents: Number(value.promotionDiscountCents ?? value.promotion_discount_cents ?? 0),
    loyaltyPoints: Number(value.loyaltyPoints ?? value.loyalty_points ?? 0),
    loyaltyDiscountCents: Number(value.loyaltyDiscountCents ?? value.loyalty_discount_cents ?? 0),
    taxSnapshot: readTaxSnapshot(value.taxSnapshot ?? value.tax_snapshot),
    createdAt: new Date(String(value.createdAt ?? value.created_at)).toISOString(),
    addons: Array.isArray(value.addons) ? value.addons : [],
    cancellationId: textOrNull(value.cancellationId),
    cancellationStatus: textOrNull(value.cancellationStatus),
    cancellationReason: textOrNull(value.cancellationReason),
    cancellationRefundCents: value.cancellationRefundCents == null ? null : Number(value.cancellationRefundCents),
    cancellationCurrency: textOrNull(value.cancellationCurrency),
    bookingNumber: textOrNull(value.bookingNumber ?? value.booking_number),
    billNumber: textOrNull(value.billNumber ?? value.bill_number),
  };
}

export const fetchBookings = createAsyncThunk<BookingListItem[], string | undefined>(
  'bookings/fetchBookings',
  async (userId) => {
    const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    const response = await api<ApiSuccess<BookingWire[]>>(`/api/booking/bookings${query}`);
    return response.data.map(normalizeBooking);
  },
);

export const createBooking = createAsyncThunk<BookingListItem, CreateBookingRequest & { userId?: string }>(
  'bookings/createBooking',
  async (request) => {
    const response = await api<ApiSuccess<BookingWire>>('/api/booking/bookings', {
      method: 'POST',
      body: JSON.stringify(request),
    });
    return normalizeBooking(response.data);
  },
);

export const updateBooking = createAsyncThunk<
  BookingListItem,
  { id: string; machineId: string; startAt: string; durationMinutes: number; confirmPrice?: boolean },
  { rejectValue: { code: string; message: string } }
>(
  'bookings/updateBooking',
  async ({ id, ...body }, { rejectWithValue }) => {
    try {
      const response = await api<ApiSuccess<BookingWire>>(`/api/booking/bookings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      return normalizeBooking(response.data);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PRICE_INCREASE') {
        return rejectWithValue({ code: error.code, message: error.message });
      }
      throw error;
    }
  },
);

export const deleteBooking = createAsyncThunk<BookingListItem | string, string>(
  'bookings/deleteBooking',
  async (id) => {
    const response = await api<ApiSuccess<BookingWire> | null>(`/api/booking/bookings/${id}`, { method: 'DELETE' });
    return response?.data ? normalizeBooking(response.data) : id;
  },
);

const bookingsSlice = createSlice({
  name: 'bookings',
  initialState,
  reducers: {
    clearCreateError(state) {
      state.createError = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchBookings.pending, (state) => {
        if (state.bookings.length === 0) state.listStatus = 'loading';
        state.listError = null;
      })
      .addCase(fetchBookings.fulfilled, (state, action) => {
        state.listStatus = 'succeeded';
        state.bookings = [...action.payload].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      })
      .addCase(fetchBookings.rejected, (state, action) => {
        state.listStatus = 'failed';
        state.listError = action.error.message ?? 'Could not load bookings';
      })
      .addCase(createBooking.pending, (state) => {
        state.createStatus = 'loading';
        state.mutationStatus = 'loading';
        state.createError = null;
        state.mutationError = null;
      })
      .addCase(createBooking.fulfilled, (state, action) => {
        state.createStatus = 'succeeded';
        state.mutationStatus = 'succeeded';
        state.bookings.unshift(action.payload);
      })
      .addCase(createBooking.rejected, (state, action) => {
        state.createStatus = 'failed';
        state.mutationStatus = 'failed';
        state.createError = action.error.message ?? 'Could not create booking';
        state.mutationError = state.createError;
      })
      .addCase(updateBooking.pending, (state) => {
        state.mutationStatus = 'loading';
        state.mutationError = null;
      })
      .addCase(updateBooking.fulfilled, (state, action) => {
        state.mutationStatus = 'succeeded';
        state.bookings = state.bookings.map((booking) => (
          booking.id === action.payload.id ? action.payload : booking
        ));
      })
      .addCase(updateBooking.rejected, (state, action) => {
        state.mutationStatus = 'failed';
        state.mutationError = action.payload?.message ?? action.error.message ?? 'Could not update booking';
      })
      .addCase(deleteBooking.pending, (state) => {
        state.mutationStatus = 'loading';
        state.mutationError = null;
      })
      .addCase(deleteBooking.fulfilled, (state, action) => {
        state.mutationStatus = 'succeeded';
        const removedId = typeof action.payload === 'string' ? action.payload : null;
        const cancelled = typeof action.payload === 'string' ? null : action.payload;
        if (removedId) {
          state.bookings = state.bookings.filter((booking) => booking.id !== removedId);
        } else if (cancelled) {
          state.bookings = state.bookings.map((booking) => (
            booking.id === cancelled.id ? cancelled : booking
          ));
        }
      })
      .addCase(deleteBooking.rejected, (state, action) => {
        state.mutationStatus = 'failed';
        state.mutationError = action.error.message ?? 'Could not delete booking';
      })
      .addCase(logout, () => initialState);
  },
});

export const { clearCreateError } = bookingsSlice.actions;
export default bookingsSlice.reducer;
