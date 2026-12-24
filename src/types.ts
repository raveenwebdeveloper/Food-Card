export interface User {
  id: string;
  email: string;
  displayName: string;
  role: 'owner' | 'staff' | 'customer';
}

export interface Category { id: string; name: string; sortOrder: number; }

export interface Product {
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  name: string;
  description: string;
  pricePaise: number;
  imageKey: string | null;
  isAvailable: boolean;
  isArchived: boolean;
}

export interface CartItem {
  productId: string;
  name: string;
  unitPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
  imageKey: string | null;
  isAvailable: boolean;
  isArchived: boolean;
}

export interface Cart {
  items: CartItem[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  paymentMethod: string;
  status: 'pending' | 'confirmed' | 'preparing' | 'ready' | 'completed' | 'cancelled';
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  createdAt: string;
  items: { name: string; qty: number; unitPricePaise: number; lineTotalPaise: number }[];
}

export const formatINR = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format((paise || 0) / 100);
