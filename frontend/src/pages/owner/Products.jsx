import { useState } from "react";
import { api } from "../../api/client";
import { useLoad } from "../../api/hooks";
import {usePagedProducts} from '../../api/productSearch';
import {usePageParam,useQueryParam} from '../../api/paging';
import ProductFilters from '../../components/ProductFilters';
import {
  Empty,
  Field,
  Modal,
  money,
  Notice,
  PageTitle,
  Pagination,
} from "../../components/Common";
export default function Products() {
  const [search, setSearch] = useQueryParam("search"),
    [category, setCategory] = useQueryParam("category"),
    [brand, setBrand] = useQueryParam("brand"),
    [page, setPage] = usePageParam(),
    [editing, setEditing] = useState(null),
    [showCategories, setShowCategories] = useState(false),
    [success, setSuccess] = useState("");
  const products = usePagedProducts({search,category,brand,page}),
    categories = useLoad("/categories/");
  return (
    <>
      <PageTitle title="Products">
        <button
          className="btn btn-primary btn-sm"
          onClick={() => setEditing({})}
        >
          Add product
        </button>
      </PageTitle>
      <Notice success={success} />
      <ProductFilters search={search} onSearch={value=>setSearch(value,["page"])} category={category} onCategory={value=>setCategory(value,["page","brand"])} brand={brand} onBrand={value=>setBrand(value,["page"])} categories={categories.data?.categories} brands={products.brands}>
        <button
          className="btn btn-outline-secondary btn-sm"
          onClick={() => setShowCategories(!showCategories)}
        >
          {showCategories ? "Hide categories" : "Categories"}
        </button>
        <button
          className="btn btn-outline-secondary btn-sm"
          disabled={products.loading}
          onClick={products.reload}
        >
          Refresh
        </button>
      </ProductFilters>
      <Notice error={categories.error} />
      {showCategories && (
        <CategoryManager
          categories={categories.data?.categories || []}
          onSaved={categories.reload}
        />
      )}
      <section className="panel fill-panel">
        <Notice error={products.error} loading={products.loading} />
        {products.data?.product.length > 0 ? (
          <div className="table-responsive">
            <table className="table table-sm align-middle">
              <thead>
                <tr>
                  <th>Product / brand</th>
                  <th>Category</th>
                  <th>Unit</th>
                  <th className="text-end">Stock</th>
                  <th className="text-end">Avg cost</th>
                  <th className="text-end">Retail</th>
                  <th className="text-end">Wholesale</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {products.data.product.map((p) => (
                  <tr key={p._id}>
                    <td>
                      <strong>{p.name}</strong>
                      <small className="d-block text-body-secondary">
                        {p.brand}
                      </small>
                    </td>
                    <td>{p.category?.name || "-"}</td>
                    <td>{p.unit}</td>
                    <td className="text-end">{p.stockQuantity}</td>
                    <td className="text-end">{Number.isSafeInteger(p.averageCostMinor)?money(p.averageCostMinor/100):"Unavailable"}</td>
                    <td className="text-end">{money(p.retailPrice)}</td>
                    <td className="text-end">{money(p.wholesalePrice)}</td>
                    <td>
                      <button
                        className="btn btn-outline-secondary btn-sm"
                        onClick={() => setEditing(p)}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !products.loading &&
          !products.error && (
            <Empty>{search || category || brand ? "No products match these filters." : "No products found. Add your first product to start."}</Empty>
          )
        )}
        <Pagination label="Products" pagination={products.data?.pagination} rows={products.data?.product.length} onPage={setPage} />
      </section>
      {editing && (
        <ProductForm
          product={editing}
          categories={categories.data?.categories || []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setSuccess(editing._id ? "Product updated." : "Product created.");
            products.reload();
          }}
        />
      )}
    </>
  );
}
function CategoryManager({ categories, onSaved }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
      setError("");
    setSuccess("");
    try {
      await api("/categories/create-category", {
        method: "POST",
        body: Object.fromEntries(new FormData(form)),
      });
      form.reset();
      setSuccess("Category added.");
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel mb-3">
      <h2 className="h6">Categories</h2>
      <p className="text-body-secondary">
        {categories.map((c) => c.name).join(" | ") || "No categories yet."}
      </p>
      <Notice error={error} success={success} />
      <form className="d-flex gap-2 flex-wrap" onSubmit={submit}>
        <input
          name="name"
          className="form-control search-input"
          aria-label="New category name"
          placeholder="Category name"
          required
          maxLength={80}
          disabled={busy}
        />
        <input
          name="description"
          className="form-control search-input"
          aria-label="Category description"
          placeholder="Description (Optional)"
          maxLength={200}
          disabled={busy}
        />
        <button
          type="submit"
          className="btn btn-outline-primary"
          disabled={busy}
        >
          {busy ? "Saving..." : "Add category"}
        </button>
      </form>
    </section>
  );
}
function ProductForm({ product, categories, onClose, onSaved }) {
  const edit = Boolean(product._id),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [suggestionMessage, setSuggestionMessage] = useState(""),
    [suggesting, setSuggesting] = useState(false);
  async function applySuggestions(event) {
    const form=event.currentTarget.form;
    setSuggesting(true);setError("");
    try {
      const result=await api(`/products/${product._id}/price-suggestions`);
      form.elements.namedItem("retailPrice").value=(result.suggestedRetailPriceMinor/100).toFixed(2);
      form.elements.namedItem("wholesalePrice").value=(result.suggestedWholesalePriceMinor/100).toFixed(2);
      setSuggestionMessage("Suggestions applied. Review and save to approve them.");
    } catch(e) { setError(e.message); }
    finally { setSuggesting(false); }
  }
  async function submit(e) {
    e.preventDefault();
    const form=e.currentTarget,body = Object.fromEntries(new FormData(form));
    try {
      body.fractionalQuantity=form.elements.namedItem('fractionalQuantity').checked;
      const parseUnits=value=>value.split(/[\n,]+/).map(text=>text.trim()).filter(Boolean).map(text=>{const match=/^([a-zA-Z][a-zA-Z _-]{0,22})\s*=\s*(\d+)\s*\/\s*(\d+)$/.exec(text);if(!match)throw new Error('Use unit=numerator/denominator, for example box=12/1 or foot=1/3.');return {unit:match[1].trim().toLowerCase(),baseNumerator:Number(match[2]),baseDenominator:Number(match[3])};});
      body.purchaseUnits=parseUnits(body.purchaseUnitsText||'');body.sellingUnits=parseUnits(body.sellingUnitsText||'');delete body.purchaseUnitsText;delete body.sellingUnitsText;
    } catch(error) { setError(error.message);return; }
    for (const key of [
      "costPrice",
      "retailPrice",
      "wholesalePrice",
      "stockQuantity",
      "minStockThreshold",
    ])
      if (key in body) body[key] = Number(body[key]);
    if (
      Object.values(body).some(
        (v) => typeof v === "number" && (!Number.isFinite(v) || v < 0),
      )
    ) {
      setError("Prices and quantities must be zero or greater.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(
        edit ? "/products/" + product._id : "/products/create-product",
        { method: edit ? "PATCH" : "POST", body },
      );
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={edit ? "Edit " + product.name : "Add product"}
      onClose={onClose}
      busy={busy}
    >
      <Notice error={error} success={suggestionMessage} />
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <>
              <div className="row g-2">
                <div className="col-7">
                  <Field label="Product name">
                    <input
                      className="form-control"
                      name="name"
                      defaultValue={product.name ?? ""}
                      required
                      maxLength={120}
                    />
                  </Field>
                </div>
                <div className="col-5">
                  <Field label="Brand">
                    <input
                      className="form-control"
                      name="brand"
                      defaultValue={product.brand ?? ""}
                      required
                      maxLength={80}
                    />
                  </Field>
                </div>
              </div>
              <div className="row g-2">
                <div className="col-7">
                  <Field label="Category">
                    <select
                      className="form-select"
                      name="category"
                      required
                      defaultValue={product.category?._id ?? product.category ?? ""}
                    >
                      <option value="" disabled>
                        Select category
                      </option>
                      {categories.map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {!categories.length && (
                    <p className="text-warning small">
                      Add a category in Products first.
                    </p>
                  )}
                </div>
                <div className="col-5">
                  <Field label="Unit">
                    <input
                      className="form-control"
                      list="shop-units"
                      name="unit"
                      defaultValue={product.unit ?? "pcs"}
                      required
                    />
                    <datalist id="shop-units">
                      <option value="pcs">Pieces</option>
                      <option value="box">Box</option>
                      <option value="meter">Meter</option>
                    </datalist>
                  </Field>
                </div>
              </div>
              <Field label="Description (Optional)">
                <input
                  className="form-control"
                  name="description"
                  defaultValue={product.description ?? ""}
                  maxLength={300}
                />
              </Field>
              <Field label="Purchase units (optional, one per line: unit=base numerator/denominator)">
                <textarea className="form-control" name="purchaseUnitsText" rows="2" placeholder="box=12/1" defaultValue={(product.purchaseUnits??[]).map(u=>`${u.unit}=${u.baseNumerator}/${u.baseDenominator}`).join('\n')}/>
              </Field>
              <Field label="Selling units (optional, one per line: unit=base numerator/denominator)">
                <textarea className="form-control" name="sellingUnitsText" rows="2" placeholder="foot=1/3" defaultValue={(product.sellingUnits??[]).map(u=>`${u.unit}=${u.baseNumerator}/${u.baseDenominator}`).join('\n')}/>
              </Field>
              <div className="form-check mb-2"><input className="form-check-input" type="checkbox" name="fractionalQuantity" id="fractionalQuantity" defaultChecked={!!product.fractionalQuantity}/><label className="form-check-label" htmlFor="fractionalQuantity">Allow fractional base quantities (measured goods)</label></div>
          </>
          <div className="row g-2">
            {[
              ["costPrice", "Opening / reference cost"],
              ["retailPrice", "Retail price"],
              ["wholesalePrice", "Wholesale price"],
              ["minStockThreshold", "Low stock threshold"],
              ...(!edit ? [["stockQuantity", "Opening stock"]] : []),
            ].map(([name, label]) => (
              <div className="col-6" key={name}>
                <Field label={label}>
                  <input
                    className="form-control"
                    name={name}
                    type="number"
                    min="0"
                    step="any"
                    defaultValue={product[name] ?? 0}
                    required
                  />
                </Field>
              </div>
            ))}
          </div>
          {edit && (
            <div className="d-flex align-items-center flex-wrap gap-2 mt-2">
              <p className="small text-body-secondary mb-0">Use Stock to adjust inventory with a reason.</p>
              <small className="text-body-secondary">Latest supplier cost: {Number.isSafeInteger(product.latestPurchaseCostMinor)?money(product.latestPurchaseCostMinor/100):"No recorded receipt"}</small>
              {Number.isSafeInteger(product.latestPurchaseCostMinor)&&<button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy||suggesting} onClick={applySuggestions}>{suggesting?"Calculating…":"Suggest prices from latest purchase cost"}</button>}
            </div>
          )}
          <button
            className="btn btn-primary mt-2"
            type="submit"
            disabled={!edit && !categories.length}
          >
            {busy ? "Saving..." : "Save product"}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
