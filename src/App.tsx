import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BarChart3, ClipboardList, Edit, Eye, EyeOff, LogIn, LogOut,
  Menu, Plus, PlusCircle, Search, ShoppingBag, ShoppingCart,
  Sparkles, Trash2, UtensilsCrossed, X,
} from 'lucide-react';
import { api } from './api.ts';
import { formatINR, type Cart, type Category, type Order, type Product, type User } from './types.ts';

type Page = 'products' | 'add-products' | 'cart' | 'checkout' | 'my-orders' | 'queue' | 'reports' | 'login';

const VALID_PAGES: Page[] = ['products', 'add-products', 'cart', 'checkout', 'my-orders', 'queue', 'reports', 'login'];

function readSavedPage(): Page {
  const h = window.location.hash.replace(/^#\/?/, '') as Page;
  if (VALID_PAGES.includes(h)) return h;
  const s = window.localStorage.getItem('fc_page') as Page;
  if (VALID_PAGES.includes(s)) return s;
  return 'products';
}

function resolveImg(imageKey: string | null | undefined, idx: number): string {
  if (imageKey) return `/api/media/${imageKey}`;
  return `/images/food-${(idx % 6) + 1}.png`;
}

function initials(name: string): string {
  const parts = (name || 'G').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'G').slice(0, 2).toUpperCase();
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [page, setPage] = useState<Page>(() => readSavedPage());
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<Cart>({ items: [], subtotalPaise: 0, taxPaise: 0, totalPaise: 0 });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [orderPopup, setOrderPopup] = useState<{
    order: Order;
    itemsText: string;
    name: string;
    phone: string;
    email: string;
    address: string;
    method: string;
  } | null>(null);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setMsg({ kind, text });
    window.setTimeout(() => setMsg(null), 4000);
  }, []);

  const go = useCallback((p: Page) => {
    setPage(p);
    setMenuOpen(false);
    window.localStorage.setItem('fc_page', p);
    if (window.location.hash !== `#${p}`) window.location.hash = p;
  }, []);

  const refreshCart = useCallback(async () => setCart(await api<Cart>('/cart')), []);
  const refreshCatalog = useCallback(async () => {
    const [cRes, pRes] = await Promise.all([
      api<{ categories: Category[] }>('/categories'),
      api<{ products: Product[] }>('/products'),
    ]);
    setCategories(cRes.categories);
    setProducts(pRes.products);
  }, []);

  useEffect(() => {
    api<{ user: User | null }>('/auth/me').then((r) => setUser(r.user)).catch(() => {});
    refreshCatalog().catch(() => {});
    refreshCart().catch(() => {});
  }, [refreshCatalog, refreshCart]);

  useEffect(() => {
    const onHash = () => {
      const next = window.location.hash.replace(/^#\/?/, '') as Page;
      if (VALID_PAGES.includes(next)) setPage(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const addToCart = async (productId: string) => {
    try {
      setCart(await api<Cart>('/cart/items', { method: 'POST', body: JSON.stringify({ productId, quantity: 1 }) }));
      notify('ok', 'Added to cart!');
    } catch (e) {
      notify('err', (e as Error).message);
    }
  };

  const updateCartQty = async (productId: string, quantity: number) => {
    try {
      setCart(await api<Cart>(`/cart/items/${productId}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }));
    } catch (e) {
      notify('err', (e as Error).message);
    }
  };

  const isStaff = Boolean(user && (user.role === 'owner' || user.role === 'staff'));
  const isOwner = user?.role === 'owner';
  const cartCount = cart.items.reduce((s, i) => s + i.quantity, 0);

  const visibleProducts = products.filter((p) => {
    if (p.isArchived) return false;
    if (activeCat && p.categoryId !== activeCat) return false;
    if (search && !p.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="fc-shell">
      {menuOpen && <div className="fc-backdrop" onClick={() => setMenuOpen(false)} />}

      {/* Fixed Crimson Red Sidebar matching uploaded Admin Panel Food Card screenshot */}
      <aside className={`fc-sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="fc-brand" onClick={() => go('products')}>
          <div className="fc-brand-ico"><UtensilsCrossed size={22} /></div>
          <div>
            <strong>Foodies</strong>
            <span>Food Card Panel</span>
          </div>
        </div>

        <nav className="fc-nav">
          <button className={`fc-nav-btn ${page === 'products' ? 'active' : ''}`} onClick={() => go('products')}>
            <UtensilsCrossed size={18} /> Food Menu
          </button>
          <button className={`fc-nav-btn ${page === 'cart' ? 'active' : ''}`} onClick={() => go('cart')}>
            <ShoppingCart size={18} /> Cart
            {cartCount > 0 && <span className="fc-nav-pill">{cartCount}</span>}
          </button>
          <button className={`fc-nav-btn ${page === 'my-orders' ? 'active' : ''}`} onClick={() => go('my-orders')}>
            <ShoppingBag size={18} /> My Orders
          </button>
          {isStaff && (
            <>
              <button className={`fc-nav-btn ${page === 'add-products' ? 'active' : ''}`} onClick={() => go('add-products')}>
                <PlusCircle size={18} /> Add Products
              </button>
              <button className={`fc-nav-btn ${page === 'queue' ? 'active' : ''}`} onClick={() => go('queue')}>
                <ClipboardList size={18} /> Orders Queue
              </button>
            </>
          )}
          {isOwner && (
            <button className={`fc-nav-btn ${page === 'reports' ? 'active' : ''}`} onClick={() => go('reports')}>
              <BarChart3 size={18} /> Sales Reports
            </button>
          )}
        </nav>

        <div className="fc-side-foot">
          {user ? (
            <>
              <div className="fc-side-user">
                <span className="fc-side-avatar">{initials(user.displayName)}</span>
                <div>
                  <strong>{user.displayName}</strong>
                  <span>{user.role}</span>
                </div>
              </div>
              <button
                className="fc-side-action"
                onClick={async () => {
                  await api('/auth/logout', { method: 'POST' }).catch(() => {});
                  setUser(null);
                  go('products');
                }}
              >
                <LogOut size={16} /> Logout
              </button>
            </>
          ) : (
            <button className="fc-side-action" onClick={() => go('login')}>
              <LogIn size={16} /> Staff Login
            </button>
          )}
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="fc-workspace">
        <header className="fc-topbar">
          <div className="fc-topbar-left">
            <button className="fc-menu-toggle" onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
            <div className="fc-search">
              <Search size={16} color="#f97316" />
              <input
                placeholder="Search burgers, pizza, drinks..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (page !== 'products') go('products');
                }}
              />
            </div>
          </div>

          <button className="fc-cart-top" onClick={() => go('cart')}>
            <ShoppingCart size={16} />
            <span>{cartCount} items</span>
            <span>·</span>
            <span>{formatINR(cart.totalPaise)}</span>
          </button>
        </header>

        {msg && (
          <div className={`fc-toast ${msg.kind === 'err' ? 'err' : ''}`}>
            <span>{msg.text}</span>
            <button onClick={() => setMsg(null)}><X size={16} /></button>
          </div>
        )}

        <main className="fc-scroll">
          {page === 'products' && (
            <div className="fc-menu-grid">
              <div>
                {/* Vibrant Orange Hero Banner */}
                <section className="fc-hero">
                  <div className="fc-hero-text">
                    <h1>Fresh Food, Fast Ordering</h1>
                    <p>Explore today&apos;s delicious menu, add items straight to your cart, and place your order in seconds.</p>
                    <button className="fc-hero-cta" onClick={() => go('cart')}>
                      View Cart ({cartCount})
                    </button>
                  </div>
                  <img src="/images/food-1.png" alt="Featured food" className="fc-hero-img" />
                </section>

                {/* Category Chips */}
                <div className="fc-section-title">Category</div>
                <div className="fc-cats">
                  <button className={`fc-cat-chip ${activeCat === '' ? 'active' : ''}`} onClick={() => setActiveCat('')}>All Menu</button>
                  {categories.map((c) => (
                    <button key={c.id} className={`fc-cat-chip ${activeCat === c.id ? 'active' : ''}`} onClick={() => setActiveCat(c.id)}>
                      {c.name}
                    </button>
                  ))}
                </div>

                {/* Menu Cards */}
                <div className="fc-section-title">Recommended Menu ({visibleProducts.length})</div>
                <div className="fc-products-grid">
                  {visibleProducts.map((p, idx) => (
                    <div className="fc-product-card" key={p.id}>
                      <div className="fc-prod-img-wrap">
                        <img src={resolveImg(p.imageKey, idx)} alt={p.name} />
                      </div>
                      <h3>{p.name}</h3>
                      <div className="fc-prod-cat">{p.categoryName || 'Special'}</div>
                      <div className="fc-prod-foot">
                        <span className="fc-price">{formatINR(p.pricePaise)}</span>
                        <button
                          className="fc-add-circle"
                          disabled={!p.isAvailable}
                          title={p.isAvailable ? 'Add to cart' : 'Unavailable'}
                          onClick={() => addToCart(p.id)}
                        >
                          <Plus size={18} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {!visibleProducts.length && (
                    <div className="fc-card" style={{ gridColumn: '1 / -1', textAlign: 'center', color: 'var(--muted)' }}>
                      No matching food items found.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Panel: Orange Balance/Total Card + Live Cart */}
              <aside className="fc-right-panel">
                <div className="fc-balance-card">
                  <span>Current Cart Total</span>
                  <strong>{formatINR(cart.totalPaise)}</strong>
                  <div className="fc-balance-meta">
                    <span>{cartCount} item(s)</span>
                    <span>COD / UPI</span>
                  </div>
                </div>

                <div className="fc-cart-panel">
                  <h3>
                    <span>Order Summary</span>
                    {cart.items.length > 0 && (
                      <button
                        className="fc-btn sm outline"
                        onClick={async () => {
                          for (const it of cart.items) await api(`/cart/items/${it.productId}`, { method: 'PATCH', body: JSON.stringify({ quantity: 0 }) });
                          setCart({ items: [], subtotalPaise: 0, taxPaise: 0, totalPaise: 0 });
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </h3>

                  {cart.items.length ? (
                    <div className="fc-mini-list">
                      {cart.items.map((it, idx) => (
                        <div className="fc-mini-item" key={it.productId}>
                          <img src={resolveImg(it.imageKey, idx)} alt={it.name} />
                          <div className="fc-mini-info">
                            <strong>{it.name}</strong>
                            <span>{formatINR(it.lineTotalPaise)}</span>
                          </div>
                          <div className="fc-qty-ctl">
                            <button className="fc-qty-btn minus" onClick={() => updateCartQty(it.productId, it.quantity - 1)}>−</button>
                            <span className="fc-qty-val">{it.quantity}</span>
                            <button className="fc-qty-btn" onClick={() => updateCartQty(it.productId, it.quantity + 1)}>+</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ fontSize: 13, color: 'var(--muted)', textAlign: 'center', padding: '20px 0' }}>
                      Your cart is empty. Tap + on any dish!
                    </p>
                  )}

                  <div className="fc-totals">
                    <div className="fc-totals-row"><span>Subtotal</span><span>{formatINR(cart.subtotalPaise)}</span></div>
                    <div className="fc-totals-row"><span>Tax</span><span>{formatINR(cart.taxPaise)}</span></div>
                    <div className="fc-totals-row grand"><span>Total</span><span>{formatINR(cart.totalPaise)}</span></div>
                  </div>

                  <button className="fc-btn full" disabled={cart.totalPaise <= 0} onClick={() => go('checkout')}>
                    Order Now
                  </button>
                </div>
              </aside>
            </div>
          )}

          {page === 'add-products' && isStaff && (
            <AddProductsView categories={categories} products={products} onRefresh={refreshCatalog} notify={notify} />
          )}

          {page === 'cart' && (
            <CartView cart={cart} onCartChange={setCart} onContinue={() => go('products')} onCheckout={() => go('checkout')} />
          )}

          {page === 'checkout' && (
            <CheckoutView
              cart={cart}
              notify={notify}
              onSuccess={(payload) => {
                setOrderPopup(payload);
                setCart({ items: [], subtotalPaise: 0, taxPaise: 0, totalPaise: 0 });
              }}
            />
          )}

          {page === 'my-orders' && <MyOrdersView />}
          {page === 'queue' && isStaff && <QueueView notify={notify} />}
          {page === 'reports' && isOwner && <ReportsView />}
          {page === 'login' && <LoginView onAuthed={(u) => { setUser(u); go('add-products'); }} />}
        </main>

        <footer className="fc-footer">
          <span><strong>Foodies</strong> · © {new Date().getFullYear()} All rights reserved</span>
          <div className="fc-credit-pill">
            <Sparkles size={13} />
            <span>Design by</span>
            <strong>Raveen Poonia</strong>
          </div>
        </footer>
      </div>

      {/* Order Confirmation Receipt Modal */}
      {orderPopup && (
        <div className="fc-modal-bg">
          <div className="fc-modal">
            <h3>Thank You for Ordering!</h3>
            <div className="fc-order-pills">
              <span>{orderPopup.itemsText}</span>
              <span className="total">Total: {formatINR(orderPopup.order.totalPaise)}</span>
            </div>
            <div className="fc-receipt-row"><strong>Order #</strong><span>{orderPopup.order.orderNumber}</span></div>
            <div className="fc-receipt-row"><strong>Name</strong><span>{orderPopup.name}</span></div>
            <div className="fc-receipt-row"><strong>Phone</strong><span>{orderPopup.phone}</span></div>
            {orderPopup.email && <div className="fc-receipt-row"><strong>Email</strong><span>{orderPopup.email}</span></div>}
            <div className="fc-receipt-row"><strong>Address</strong><span>{orderPopup.address}</span></div>
            <div className="fc-receipt-row"><strong>Payment</strong><span>{orderPopup.method}</span></div>
            <button className="fc-btn orange full" style={{ marginTop: 18 }} onClick={() => { setOrderPopup(null); go('products'); }}>
              Continue Shopping
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* Add / Update / Delete Products */
function AddProductsView({ categories, products, onRefresh, notify }: {
  categories: Category[];
  products: Product[];
  onRefresh: () => Promise<void>;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const [name, setName] = useState('');
  const [priceInr, setPriceInr] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>();
  const [editing, setEditing] = useState<{ product: Product; idx: number } | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editImg, setEditImg] = useState<string | undefined>();

  const readFile = (e: ChangeEvent<HTMLInputElement>, cb: (s: string) => void) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { notify('err', 'Image must be <= 2 MB'); return; }
    const r = new FileReader();
    r.onload = () => cb(String(r.result));
    r.readAsDataURL(f);
  };

  return (
    <>
      <form className="fc-card" onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        try {
          await api('/products', {
            method: 'POST',
            body: JSON.stringify({
              name,
              pricePaise: Math.round(Number(priceInr) * 100),
              categoryId: categoryId || null,
              imageDataUrl,
            }),
          });
          setName(''); setPriceInr(''); setImageDataUrl(undefined);
          notify('ok', 'Product added successfully!');
          await onRefresh();
        } catch (err) {
          notify('err', (err as Error).message);
        }
      }}>
        <div className="fc-card-head"><h2>Add a New Product</h2></div>
        <div className="fc-form-grid">
          <label className="fc-field">Product Name<input className="fc-input" required placeholder="e.g. Cheese Burger" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="fc-field">Price (₹)<input className="fc-input" type="number" step="0.01" min="0" required placeholder="e.g. 149" value={priceInr} onChange={(e) => setPriceInr(e.target.value)} /></label>
          <label className="fc-field">Category
            <select className="fc-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Optional Category</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="fc-field">Product Image (≤ 2 MB)<input className="fc-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => readFile(e, setImageDataUrl)} /></label>
        </div>
        <button type="submit" className="fc-btn orange"><Plus size={16} /> Add Product</button>
      </form>

      <div className="fc-card">
        <div className="fc-card-head"><h2>Menu Products ({products.length})</h2></div>
        <div className="fc-table-wrap">
          <table className="fc-table">
            <thead>
              <tr><th>Image</th><th>Name</th><th>Category</th><th>Price</th><th>Action</th></tr>
            </thead>
            <tbody>
              {products.map((p, idx) => (
                <tr key={p.id}>
                  <td><img src={resolveImg(p.imageKey, idx)} alt={p.name} /></td>
                  <td><strong>{p.name}</strong></td>
                  <td><span className="fc-badge orange">{p.categoryName || 'Special'}</span></td>
                  <td><strong style={{ color: 'var(--red-600)' }}>{formatINR(p.pricePaise)}</strong></td>
                  <td>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        className="fc-btn sm orange"
                        onClick={() => {
                          setEditing({ product: p, idx });
                          setEditName(p.name);
                          setEditPrice(String(p.pricePaise / 100));
                          setEditImg(undefined);
                        }}
                      >
                        <Edit size={13} /> Update
                      </button>
                      <button
                        className="fc-btn sm"
                        onClick={async () => {
                          if (!window.confirm(`Delete "${p.name}"?`)) return;
                          await api(`/products/${p.id}`, { method: 'DELETE' });
                          notify('ok', 'Product removed.');
                          onRefresh();
                        }}
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!products.length && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 20 }}>No products added yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="fc-modal-bg">
          <form className="fc-modal" onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api(`/products/${editing.product.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                  name: editName,
                  pricePaise: Math.round(Number(editPrice) * 100),
                  ...(editImg ? { imageDataUrl: editImg } : {}),
                }),
              });
              setEditing(null);
              notify('ok', 'Product updated!');
              onRefresh();
            } catch (err) {
              notify('err', (err as Error).message);
            }
          }}>
            <h3>Update Product</h3>
            <div style={{ textAlign: 'center', marginBottom: 14 }}>
              <img src={resolveImg(editing.product.imageKey, editing.idx)} alt={editing.product.name} style={{ height: 120, objectFit: 'contain' }} />
            </div>
            <label className="fc-field" style={{ marginBottom: 10 }}>Name<input className="fc-input" required value={editName} onChange={(e) => setEditName(e.target.value)} /></label>
            <label className="fc-field" style={{ marginBottom: 10 }}>Price (₹)<input className="fc-input" type="number" step="0.01" min="0" required value={editPrice} onChange={(e) => setEditPrice(e.target.value)} /></label>
            <label className="fc-field" style={{ marginBottom: 16 }}>New Image (optional)<input className="fc-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => readFile(e, setEditImg)} /></label>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" className="fc-btn outline" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="fc-btn orange">Save Update</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

/* Full Cart Page */
function CartView({ cart, onCartChange, onContinue, onCheckout }: {
  cart: Cart;
  onCartChange: (c: Cart) => void;
  onContinue: () => void;
  onCheckout: () => void;
}) {
  const [draftQty, setDraftQty] = useState<Record<string, number>>({});
  const updateItem = async (productId: string, quantity: number) => {
    onCartChange(await api<Cart>(`/cart/items/${productId}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }));
  };

  return (
    <div className="fc-card">
      <div className="fc-card-head">
        <h2>Shopping Cart</h2>
        <button className="fc-btn sm outline" onClick={onContinue}>Continue Shopping</button>
      </div>
      <div className="fc-table-wrap">
        <table className="fc-table">
          <thead><tr><th>Image</th><th>Name</th><th>Price</th><th>Quantity</th><th>Total</th><th>Action</th></tr></thead>
          <tbody>
            {cart.items.map((it, idx) => (
              <tr key={it.productId}>
                <td><img src={resolveImg(it.imageKey, idx)} alt={it.name} /></td>
                <td><strong>{it.name}</strong></td>
                <td>{formatINR(it.unitPricePaise)}</td>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      className="fc-input"
                      style={{ width: 72, padding: '6px 8px' }}
                      type="number"
                      min={1}
                      max={99}
                      value={draftQty[it.productId] ?? it.quantity}
                      onChange={(e) => setDraftQty({ ...draftQty, [it.productId]: Number(e.target.value) })}
                    />
                    <button className="fc-btn sm orange" onClick={() => updateItem(it.productId, draftQty[it.productId] ?? it.quantity)}>Update</button>
                  </div>
                </td>
                <td><strong>{formatINR(it.lineTotalPaise)}</strong></td>
                <td>
                  <button className="fc-btn sm" onClick={() => updateItem(it.productId, 0)}><Trash2 size={13} /> Remove</button>
                </td>
              </tr>
            ))}
            {!cart.items.length && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24 }}>Your cart is empty.</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 18 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>Grand Total: <span style={{ color: 'var(--red-600)' }}>{formatINR(cart.totalPaise)}</span></div>
        <div style={{ display: 'flex', gap: 10 }}>
          {cart.items.length > 0 && (
            <button
              className="fc-btn outline"
              onClick={async () => {
                if (!window.confirm('Clear all items from cart?')) return;
                for (const it of cart.items) await api(`/cart/items/${it.productId}`, { method: 'PATCH', body: JSON.stringify({ quantity: 0 }) });
                onCartChange({ items: [], subtotalPaise: 0, taxPaise: 0, totalPaise: 0 });
              }}
            >
              Delete All
            </button>
          )}
          <button className="fc-btn" disabled={cart.totalPaise <= 0} onClick={onCheckout}>Proceed to Checkout</button>
        </div>
      </div>
    </div>
  );
}

/* Checkout Page (all 10 fields) */
function CheckoutView({ cart, notify, onSuccess }: {
  cart: Cart;
  notify: (k: 'ok' | 'err', m: string) => void;
  onSuccess: (p: { order: Order; itemsText: string; name: string; phone: string; email: string; address: string; method: string }) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [method, setMethod] = useState<'cod' | 'upi'>('cod');
  const [flat, setFlat] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [country, setCountry] = useState('India');
  const [pin, setPin] = useState('');

  return (
    <form className="fc-card" onSubmit={async (e: FormEvent) => {
      e.preventDefault();
      const address = `${flat}, ${street}, ${city}, ${stateName}, ${country} - ${pin}`;
      const itemsText = cart.items.map((i) => `${i.name} (${i.quantity})`).join(', ');
      try {
        const r = await api<{ order: Order }>('/checkout', {
          method: 'POST',
          body: JSON.stringify({ customerName: name, customerPhone: phone, deliveryAddress: address, paymentMethod: method }),
        });
        onSuccess({ order: r.order, itemsText, name, phone, email, address, method: method === 'cod' ? 'Cash on Delivery' : 'UPI' });
      } catch (err) {
        notify('err', (err as Error).message);
      }
    }}>
      <div className="fc-card-head"><h2>Complete Your Order</h2></div>
      <div className="fc-order-pills">
        {cart.items.length ? cart.items.map((it) => <span key={it.productId}>{it.name} ({it.quantity})</span>) : <span>Cart is empty!</span>}
        <span className="total">Grand Total: {formatINR(cart.totalPaise)}</span>
      </div>

      <div className="fc-form-grid">
        <label className="fc-field">Your Name<input className="fc-input" required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="fc-field">Your Number<input className="fc-input" required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className="fc-field">Your Email<input className="fc-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="fc-field">Payment Method
          <select className="fc-input" value={method} onChange={(e) => setMethod(e.target.value as 'cod' | 'upi')}>
            <option value="cod">Cash on Delivery</option>
            <option value="upi">UPI</option>
          </select>
        </label>
        <label className="fc-field">Address Line 1<input className="fc-input" required value={flat} onChange={(e) => setFlat(e.target.value)} /></label>
        <label className="fc-field">Address Line 2<input className="fc-input" required value={street} onChange={(e) => setStreet(e.target.value)} /></label>
        <label className="fc-field">City<input className="fc-input" required value={city} onChange={(e) => setCity(e.target.value)} /></label>
        <label className="fc-field">State<input className="fc-input" required value={stateName} onChange={(e) => setStateName(e.target.value)} /></label>
        <label className="fc-field">Country<input className="fc-input" required value={country} onChange={(e) => setCountry(e.target.value)} /></label>
        <label className="fc-field">Pin Code<input className="fc-input" required value={pin} onChange={(e) => setPin(e.target.value)} /></label>
      </div>
      <button type="submit" className="fc-btn full" disabled={cart.totalPaise <= 0}>Order Now</button>
    </form>
  );
}

function MyOrdersView() {
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(() => { api<{ orders: Order[] }>('/my-orders').then((r) => setOrders(r.orders)).catch(() => {}); }, []);
  return (
    <div className="fc-card">
      <div className="fc-card-head"><h2>My Orders</h2></div>
      <div className="fc-table-wrap">
        <table className="fc-table">
          <thead><tr><th>Order #</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td><strong>{o.orderNumber}</strong></td>
                <td>{o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}</td>
                <td><strong>{formatINR(o.totalPaise)}</strong></td>
                <td><span className={`fc-badge ${o.status === 'completed' ? 'green' : o.status === 'cancelled' ? 'red' : 'orange'}`}>{o.status}</span></td>
              </tr>
            ))}
            {!orders.length && <tr><td colSpan={4} style={{ textAlign: 'center', padding: 20 }}>No orders placed yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function QueueView({ notify }: { notify: (k: 'ok' | 'err', m: string) => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const load = useCallback(async () => { const r = await api<{ orders: Order[] }>('/orders'); setOrders(r.orders); }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);
  const next: Record<string, { label: string; to: string; cls: string }[]> = {
    pending: [{ label: 'Confirm', to: 'confirmed', cls: 'fc-btn sm orange' }, { label: 'Cancel', to: 'cancelled', cls: 'fc-btn sm' }],
    confirmed: [{ label: 'Prepare', to: 'preparing', cls: 'fc-btn sm orange' }],
    preparing: [{ label: 'Ready', to: 'ready', cls: 'fc-btn sm orange' }],
    ready: [{ label: 'Complete', to: 'completed', cls: 'fc-btn sm' }],
  };
  return (
    <div className="fc-card">
      <div className="fc-card-head"><h2>Orders Queue</h2></div>
      <div className="fc-table-wrap">
        <table className="fc-table">
          <thead><tr><th>Order #</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td><strong>{o.orderNumber}</strong></td>
                <td>{o.customerName}<div style={{ fontSize: 12, color: 'var(--muted)' }}>{o.customerPhone}</div></td>
                <td>{o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}</td>
                <td><strong>{formatINR(o.totalPaise)}</strong></td>
                <td><span className={`fc-badge ${o.status === 'completed' ? 'green' : o.status === 'cancelled' ? 'red' : 'orange'}`}>{o.status}</span></td>
                <td>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(next[o.status] || []).map((a) => (
                      <button key={a.to} className={a.cls} onClick={async () => {
                        await api(`/orders/${o.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: a.to }) });
                        notify('ok', `Order → ${a.to}`);
                        load();
                      }}>{a.label}</button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
            {!orders.length && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 20 }}>No orders in queue.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReportsView() {
  const [data, setData] = useState<{
    kpis: { completedOrders: number; activeOrders: number; cancelledOrders: number; totalRevenuePaise: number; aovPaise: number };
    topItems: { name: string; qty: number; revenuePaise: number }[];
  } | null>(null);
  useEffect(() => { api('/admin/reports').then((d) => setData(d as typeof data)).catch(() => {}); }, []);
  if (!data) return <div className="fc-card" style={{ textAlign: 'center' }}>Loading…</div>;
  return (
    <>
      <div className="fc-kpi-grid">
        <div className="fc-kpi"><span>Total Revenue</span><strong>{formatINR(data.kpis.totalRevenuePaise)}</strong></div>
        <div className="fc-kpi"><span>Avg Order</span><strong>{formatINR(data.kpis.aovPaise)}</strong></div>
        <div className="fc-kpi"><span>Completed Orders</span><strong>{data.kpis.completedOrders}</strong></div>
        <div className="fc-kpi"><span>Active Orders</span><strong>{data.kpis.activeOrders}</strong></div>
      </div>
      <div className="fc-card">
        <div className="fc-card-head"><h2>Top Selling Items</h2></div>
        <div className="fc-table-wrap">
          <table className="fc-table">
            <thead><tr><th>Item</th><th>Qty Sold</th><th>Revenue</th></tr></thead>
            <tbody>
              {data.topItems.map((i) => <tr key={i.name}><td><strong>{i.name}</strong></td><td>{i.qty}</td><td><strong>{formatINR(i.revenuePaise)}</strong></td></tr>)}
              {!data.topItems.length && <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20 }}>No sales yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function LoginView({ onAuthed }: { onAuthed: (u: User) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="fc-login-wrap">
      <form className="fc-card" style={{ borderTop: '5px solid var(--orange-500)' }} onSubmit={async (e) => {
        e.preventDefault(); setErr('');
        try {
          const r = await api<{ user: User }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
          onAuthed(r.user);
        } catch (e) { setErr((e as Error).message); }
      }}>
        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          <div className="fc-brand-ico" style={{ margin: '0 auto 10px' }}><UtensilsCrossed size={22} /></div>
          <h2 style={{ marginBottom: 4 }}>Staff / Owner Login</h2>
          <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>Sign in to manage products, orders, and reports</p>
        </div>
        {err && <div style={{ background: '#fee2e2', color: 'var(--red-700)', padding: '9px 12px', borderRadius: 10, fontSize: 13, marginBottom: 12, fontWeight: 600 }}>{err}</div>}
        <label className="fc-field" style={{ marginBottom: 12 }}>Email<input className="fc-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="fc-field" style={{ marginBottom: 16 }}>Password
          <div className="fc-pwd-wrap">
            <input className="fc-input" type={showPwd ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="fc-eye" onClick={() => setShowPwd((v) => !v)} aria-label="Toggle password">
              {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </label>
        <button type="submit" className="fc-btn orange full">Login</button>
      </form>
    </div>
  );
}
