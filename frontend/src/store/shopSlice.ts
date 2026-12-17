import type { IShop } from "@/types/shop.types";
import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

interface ShopState {
  shops: IShop[];
  selectedShop: IShop | null;
}

const initialState: ShopState = {
  shops: [],
  selectedShop: null,
};

const shopSlice = createSlice({
  name: "shop",
  initialState,
  reducers: {
    setShops: (state, action: PayloadAction<IShop[]>) => {
      state.shops = action.payload;
    },

    setSelectedShop: (state, action: PayloadAction<IShop>) => {
      state.selectedShop = action.payload;
    },

    updateShop: (state, action: PayloadAction<IShop>) => {
      const updatedShop = action.payload;
      const index = state.shops.findIndex(
        (shop) => shop._id === updatedShop._id,
      );

      if (index !== -1) {
        state.shops[index] = updatedShop;
      } else {
        state.shops.push(updatedShop);
      }

      if (state.selectedShop?._id === updatedShop._id) {
        state.selectedShop = updatedShop;
      }
    },

    removeShop: (state, action: PayloadAction<string>) => {
      state.shops = state.shops.filter((shop) => shop._id !== action.payload);
    },

    deactivateShop: (state, action: PayloadAction<string>) => {
      const shop = state.shops.find((shop) => shop._id === action.payload);

      if (shop) {
        shop.isActive = false;
      }
    },

    clearSelectedShop: (state) => {
      state.selectedShop = null;
    },

    clearShops: (state) => {
      state.shops = [];
      state.selectedShop = null;
    },
  },
});

export const {
  setShops,
  setSelectedShop,
  updateShop,
  removeShop,
  deactivateShop,
  clearSelectedShop,
  clearShops,
} = shopSlice.actions;

export default shopSlice.reducer;
