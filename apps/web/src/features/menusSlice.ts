import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type { ApiSuccess, CreateMenu, Menu, MenuAccess, UpdateMenu } from '@arcade/contracts';
import { api } from '../api';
import { logout } from './authSlice';

type ResourceStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

type MenusState = {
  menus: Menu[];
  menusStatus: ResourceStatus;
  menusError: string | null;
  access: MenuAccess[];
  accessStatus: ResourceStatus;
  accessError: string | null;
  saveStatus: ResourceStatus;
  saveError: string | null;
};

const initialState: MenusState = {
  menus: [],
  menusStatus: 'idle',
  menusError: null,
  access: [],
  accessStatus: 'idle',
  accessError: null,
  saveStatus: 'idle',
  saveError: null,
};

export const fetchMenus = createAsyncThunk<Menu[]>('menus/fetchMenus', async () => {
  const response = await api<ApiSuccess<Menu[]>>('/api/identity/menus');
  return response.data;
});

export const fetchMenuAccess = createAsyncThunk<MenuAccess[]>('menus/fetchAccess', async () => {
  const response = await api<ApiSuccess<MenuAccess[]>>('/api/identity/menus/access');
  return response.data;
});

export const createMenu = createAsyncThunk<Menu, CreateMenu>('menus/create', async (input) => {
  const response = await api<ApiSuccess<Menu>>('/api/identity/menus', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return response.data;
});

export const updateMenu = createAsyncThunk<Menu, { id: string } & UpdateMenu>(
  'menus/update',
  async ({ id, ...patch }) => {
    const response = await api<ApiSuccess<Menu>>(`/api/identity/menus/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return response.data;
  },
);

export const deleteMenu = createAsyncThunk<string, string>('menus/delete', async (id) => {
  await api<void>(`/api/identity/menus/${id}`, { method: 'DELETE' });
  return id;
});

function withoutBranch(menus: Menu[], id: string): Menu[] {
  const drop = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const menu of menus) {
      if (menu.parentId && drop.has(menu.parentId) && !drop.has(menu.id)) {
        drop.add(menu.id);
        grew = true;
      }
    }
  }
  return menus.filter((menu) => !drop.has(menu.id));
}

const menusSlice = createSlice({
  name: 'menus',
  initialState,
  reducers: {
    clearMenuSaveError(state) {
      state.saveError = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchMenus.pending, (state) => {
        state.menusStatus = 'loading';
        state.menusError = null;
      })
      .addCase(fetchMenus.fulfilled, (state, action) => {
        state.menusStatus = 'succeeded';
        state.menus = action.payload;
      })
      .addCase(fetchMenus.rejected, (state, action) => {
        state.menusStatus = 'failed';
        state.menusError = action.error.message ?? 'Could not load menus';
      })
      .addCase(fetchMenuAccess.pending, (state) => {
        state.accessStatus = 'loading';
        state.accessError = null;
      })
      .addCase(fetchMenuAccess.fulfilled, (state, action) => {
        state.accessStatus = 'succeeded';
        state.access = action.payload;
      })
      .addCase(fetchMenuAccess.rejected, (state, action) => {
        state.accessStatus = 'failed';
        state.accessError = action.error.message ?? 'Could not load menu access';
      })
      .addCase(createMenu.fulfilled, (state, action) => {
        state.saveStatus = 'succeeded';
        state.menus.unshift(action.payload);
      })
      .addCase(updateMenu.fulfilled, (state, action) => {
        state.saveStatus = 'succeeded';
        const index = state.menus.findIndex((menu) => menu.id === action.payload.id);
        if (index >= 0) state.menus[index] = action.payload;
      })
      .addCase(deleteMenu.fulfilled, (state, action) => {
        state.saveStatus = 'succeeded';
        state.menus = withoutBranch(state.menus, action.payload);
      })
      .addMatcher(
        (action) => [
          createMenu.pending.type,
          updateMenu.pending.type,
          deleteMenu.pending.type,
        ].includes(action.type),
        (state) => {
          state.saveStatus = 'loading';
          state.saveError = null;
        },
      )
      .addMatcher(
        (action): action is { type: string; error: { message?: string } } =>
          [
            createMenu.rejected.type,
            updateMenu.rejected.type,
            deleteMenu.rejected.type,
          ].includes(action.type),
        (state, action) => {
          state.saveStatus = 'failed';
          state.saveError = action.error.message ?? 'Request failed';
        },
      )
      .addMatcher((action) => action.type === logout.type, () => initialState);
  },
});

export const { clearMenuSaveError } = menusSlice.actions;
export default menusSlice.reducer;
