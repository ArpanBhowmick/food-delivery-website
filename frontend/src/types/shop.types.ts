
export interface IShopLocation {
  type: "Point";
  coordinates: [number, number];
}

export interface IShop {
  _id: string;
  name: string;
  description?: string;
  categoryTags?: string[];
  city: string;
  state: string;
  address: string;
  location?: IShopLocation;
  image?: {
    url: string;
    publicId: string;
  };
  owner: string;
  isActive?: boolean;
  
  createdAt: string;
  updatedAt: string;
}