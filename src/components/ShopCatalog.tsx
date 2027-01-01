import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Sparkles,
  X,
  Layers,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import { BULLION_CATEGORIES, CATEGORIES_LIST } from '../data/seedData';
import { categoryPageByName } from '../data/categoryPages';
import { ProductCard } from './ProductCard';
import { startContentHere } from '../utils/startData';
import { sizedImage } from '../utils/productImages';
import { useGoldStore } from '../context/GoldStoreContext';
import { toPersianDigits, formatWeight } from '../utils/persianFormatter';
import { catalogCategoryCounts, catalogWeightBounds, filterCatalogProducts, sortCatalogProducts, type CatalogSort } from '../utils/catalogFilters';

export const ShopCatalog: React.FC = () => {
  const {
    products,
    productsLoading,
    productsError,
    refreshProducts,
    collections,
    goldPrice,
    settings,
    selectedCategory,
    setSelectedCategory,
    selectedCollection,
    setSelectedCollection,
    searchQuery,
    setSearchQuery,
    setQuickViewProduct,
    selectedLetter, setSelectedLetter,
    maxWeight, setMaxWeight,
    onlyInStock, setOnlyInStock,
    sortBy, setSortBy, resetCatalogFilters,
    activeTab,
  } = useGoldStore();
  // Only the dedicated shop page uses this as its main heading; elsewhere the page already has one.
  const Heading = activeTab === 'shop' ? 'h1' : 'h2';

  const categoryPage = activeTab === 'shop' ? categoryPageByName(selectedCategory) : undefined;

  const [startList] = useState(() => window.location.pathname.startsWith('/shop') ? startContentHere() : null);
  const loadingList = startList && startContentHere();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const filters = useMemo(() => ({ selectedCategory, selectedCollection, searchQuery, selectedLetter, maxWeight, onlyInStock, sortBy }),
    [selectedCategory, selectedCollection, searchQuery, selectedLetter, maxWeight, onlyInStock, sortBy]);
  const filteredProducts = useMemo(() => sortCatalogProducts(filterCatalogProducts(products, filters), sortBy, goldPrice.pricePerGram, settings),
    [products, filters, sortBy, goldPrice.pricePerGram, settings]);
  const categoryCounts = useMemo(() => catalogCategoryCounts(products, filters), [products, filters]);
  const categoryTotal = [...categoryCounts.values()].reduce((total, count) => total + count, 0);
  const letterProducts = useMemo(() => filterCatalogProducts(products, { ...filters, selectedLetter: null }), [products, filters]);
  const weightBounds = useMemo(() => catalogWeightBounds(products, filters), [products, filters]);
  // While the weight slider is in use, the matching gold pieces show right under it, lightest first.
  const weightMatches = useMemo(() => maxWeight === null ? [] : filteredProducts
    .filter(product => product.pricingMode !== 'fixed' && product.pricingMode !== 'tokeniko').sort((a, b) => a.weight - b.weight), [filteredProducts, maxWeight]);
  const alphabetLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const clearAllFilters = resetCatalogFilters;
  const collectionTitle = collections.find(collection => collection.name === selectedCollection)?.titleFa || selectedCollection;
  const activeFilters = [
    ...(selectedCollection ? [{ label: collectionTitle!, clear: () => setSelectedCollection(null) }] : []),
    ...(selectedCategory ? [{ label: `دسته: ${selectedCategory}`, clear: () => setSelectedCategory(null) }] : []),
    ...(selectedLetter ? [{ label: `حرف: ${selectedLetter}`, clear: () => setSelectedLetter(null) }] : []),
    ...(searchQuery.trim() ? [{ label: `جستجو: ${searchQuery}`, clear: () => setSearchQuery('') }] : []),
    ...(maxWeight !== null ? [{ label: `وزن طلا تا ${formatWeight(maxWeight)}`, clear: () => setMaxWeight(null) }] : []),
    ...(onlyInStock ? [{ label: 'فقط موجود', clear: () => setOnlyInStock(false) }] : []),
  ];
  const hasActiveFilters = activeFilters.length > 0 || sortBy !== 'newest';

  return (
    <section id="shop-catalog-section"
      className="py-5 sm:py-14 px-3 sm:px-6 lg:px-8 inana-glass-backdrop min-h-screen w-full min-w-0 relative">
      <div className="max-w-7xl mx-auto w-full min-w-0 relative z-10">
        {/* Catalog Banner / Header */}
        <div className="text-center max-w-2xl mx-auto mb-4 sm:mb-10">
          <div className="hidden sm:inline-flex items-center gap-2 text-xs font-semibold text-[#E6CA65] uppercase tracking-widest mb-3 px-4 py-1.5 rounded-full bg-[#0B152B] border border-[#D4AF37]/35 shadow-sm">
            <Layers className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>گالری طلا و مروارید اینانا</span>
          </div>

          <div className="flex items-center justify-center gap-3 mb-2">
            <span className="hidden sm:inline-block h-[1px] w-8 sm:w-12 bg-gradient-to-r from-transparent via-[#D4AF37]/50 to-transparent" />
            <Heading className="text-xl sm:text-4xl font-extrabold gold-gradient-text tracking-wide">
              {categoryPage?.heading || 'ویترین زیورآلات اینانا'}
            </Heading>
            <span className="hidden sm:inline-block h-[1px] w-8 sm:w-12 bg-gradient-to-r from-transparent via-[#D4AF37]/50 to-transparent" />
          </div>

          <p className="text-slate-300 text-xs sm:text-sm mt-2 font-light leading-relaxed max-w-xl mx-auto">
            {categoryPage?.intro || 'مجموعه‌ای از زیورآلات طلا با قیمت روز و مرواریدهای منتخب با قیمت ثابت.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          {/* Active Filter summary */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-300 font-medium">
              نمایش {toPersianDigits(filteredProducts.length)} محصول
            </span>
            {activeFilters.map(filter => (
              <button key={filter.label} onClick={filter.clear} aria-label={`حذف ${filter.label}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/10 px-2.5 py-1 text-[#E6CA65]">
                <span className="break-words">{filter.label}</span><X className="h-3 w-3 shrink-0" />
              </button>
            ))}
            {hasActiveFilters && (
              <button
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300 mr-2 bg-rose-500/15 px-2.5 py-1 rounded-lg border border-rose-500/30"
              >
                <X className="w-3 h-3" />
                <span>حذف همه فیلترها</span>
              </button>
            )}
          </div>

          <button type="button" onClick={() => setFiltersOpen(open => !open)}
            aria-expanded={filtersOpen} aria-controls="catalog-filter-panel"
            className="sm:hidden inline-flex items-center gap-2 rounded-xl border border-[#D4AF37]/35 px-3 py-2 text-xs text-[#E6CA65]">
            <SlidersHorizontal className="h-4 w-4" />
            فیلتر و مرتب‌سازی
            <ChevronDown className={`h-4 w-4 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
        <div id="catalog-filter-panel" className={`${filtersOpen ? 'block' : 'hidden'} sm:block rounded-2xl border border-[#D4AF37]/25 bg-[#081224]/85 p-3 sm:p-4 mb-4 sm:mb-8`}>
          {/* Categories Chips Bar */}
          <div className="flex flex-wrap items-center gap-2 mb-4 w-full min-w-0">
            <button
              aria-pressed={selectedCategory === null}
              onClick={() => {
                setSelectedCategory(null);
                setSelectedLetter(null);
              }}
              className={`px-4 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm whitespace-nowrap transition-all ${
                selectedCategory === null
                  ? 'bg-gradient-to-r from-[#D4AF37] via-[#C5A059] to-[#B38A30] text-slate-950 font-bold shadow-[0_4px_18px_rgba(212,175,55,0.3)]'
                  : 'bg-[#0B152B] text-slate-300 hover:text-white border border-[#D4AF37]/20 hover:border-[#D4AF37]/50'
              }`}
            >
              همه دسته‌ها ({toPersianDigits(categoryTotal)})
            </button>
            {[...CATEGORIES_LIST, ...BULLION_CATEGORIES].filter(cat => (categoryCounts.get(cat) || 0) > 0 || cat === selectedCategory).map((cat) => {
              const count = categoryCounts.get(cat) || 0;
              const isSelected = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  aria-pressed={isSelected}
                  onClick={() => {
                    const nextCategory = isSelected ? null : cat;
                    setSelectedCategory(nextCategory);
                    if (nextCategory !== 'حروف انگلیسی') {
                      setSelectedLetter(null);
                    }
                  }}
                  className={`px-4 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm whitespace-nowrap transition-all ${
                    isSelected
                      ? 'bg-gradient-to-r from-[#D4AF37] via-[#C5A059] to-[#B38A30] text-slate-950 font-bold shadow-[0_4px_18px_rgba(212,175,55,0.3)]'
                      : 'bg-[#0B152B] text-slate-300 hover:text-white border border-[#D4AF37]/20 hover:border-[#D4AF37]/50'
                  }`}
                >
                  {cat} ({toPersianDigits(count)})
                </button>
              );
            })}
          </div>

          {/* INANA LETTERS Alphabet Quick Bar - Only shown in English Letters category */}
          {(selectedCategory === 'حروف انگلیسی' || selectedCollection === 'INANA LETTERS') && (
            <div className="bg-[#081224]/90 border border-[#D4AF37]/35 rounded-2xl p-3.5 sm:p-4 mb-6 sm:mb-8 shadow-md w-full max-w-full overflow-hidden">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-[#F5E8C7] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>انتخاب حرف:</span>
                </span>
                {selectedLetter && (
                  <button
                    onClick={() => setSelectedLetter(null)}
                    className="text-[11px] text-[#D4AF37] hover:underline"
                  >
                    حذف فیلتر حرف ({selectedLetter})
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {alphabetLetters.filter(char => char === selectedLetter || letterProducts.some(product => product.letter?.toUpperCase() === char)).map((char) => {
                  const isSelected = selectedLetter === char;
                  const hasProduct = letterProducts.some(
                    (p) => p.letter?.toUpperCase() === char.toUpperCase()
                  );
                  return (
                    <button
                      key={char}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedLetter(isSelected ? null : char)}
                      className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg text-xs font-bold font-serif-brand transition-all flex items-center justify-center ${
                        isSelected
                          ? 'bg-[#D4AF37] text-slate-950 scale-110 shadow-md ring-2 ring-[#D4AF37]/60'
                          : hasProduct
                          ? 'bg-[#050B17] text-[#D4AF37] border border-[#D4AF37]/40 hover:bg-[#D4AF37]/25'
                          : 'bg-[#050B17]/50 text-slate-600 border border-slate-800 opacity-40 cursor-not-allowed'
                      }`}
                      disabled={!hasProduct}
                      title={hasProduct ? `پلاک حرف ${char}` : `حرف ${char} ناموجود`}
                    >
                      {char}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Controls: Weight Slider, In-Stock, Sort */}
          <div className="flex flex-wrap items-center gap-3 w-full">
            {/* Weight Filter */}
            {weightBounds && <div className="flex w-full sm:w-auto flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-[#050B17] border border-[#D4AF37]/25 px-3 py-2 rounded-xl text-xs">
              <div className="flex items-center justify-between gap-3 whitespace-nowrap">
                <span className="text-slate-300">حداکثر وزن طلا:</span>
                <span className="font-bold text-[#D4AF37]">{maxWeight === null ? 'همه وزن‌ها' : formatWeight(maxWeight)}</span>
              </div>
              <input
                type="range"
                aria-label="حداکثر وزن طلا"
                min={weightBounds.min}
                max={weightBounds.max}
                step={weightBounds.step}
                value={maxWeight ?? weightBounds.max}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  setMaxWeight(value >= weightBounds.max ? null : value);
                }}
                className="w-full sm:w-24 h-2 bg-slate-700 rounded-lg accent-[#D4AF37]"
              />
            </div>}

            {/* In-Stock Toggle */}
            <label className="flex items-center gap-2 bg-[#050B17] border border-[#D4AF37]/25 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs text-slate-200 cursor-pointer hover:border-[#D4AF37]/50">
              <input
                type="checkbox"
                checked={onlyInStock}
                onChange={(e) => setOnlyInStock(e.target.checked)}
                className="accent-[#D4AF37] rounded"
              />
              <span>فقط موجود</span>
            </label>

            {/* Sort Dropdown */}
            <div className="flex items-center gap-1.5 bg-[#050B17] border border-[#D4AF37]/25 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs text-slate-200">
              <ArrowUpDown className="w-3.5 h-3.5 text-[#D4AF37]" />
              <select
                aria-label="مرتب‌سازی محصولات"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as CatalogSort)}
                className="bg-transparent text-slate-100 outline-none cursor-pointer text-xs"
              >
                <option value="newest" className="bg-[#050B17]">
                  جدیدترین‌ها
                </option>
                <option value="bestseller" className="bg-[#050B17]">
                  پرفروش‌ترین‌ها
                </option>
                <option value="price-asc" className="bg-[#050B17]">
                  قیمت: ارزان‌ترین
                </option>
                <option value="price-desc" className="bg-[#050B17]">
                  قیمت: گران‌ترین
                </option>
                <option value="weight-asc" className="bg-[#050B17]">
                  وزن: سبک‌ترین
                </option>
                <option value="weight-desc" className="bg-[#050B17]">
                  وزن: سنگین‌ترین
                </option>
              </select>
            </div>
          </div>

          {/* Gold pieces up to the chosen weight, updating as the slider moves. */}
          {maxWeight !== null && (
            <div className="mt-3 w-full min-w-0" aria-live="polite">
              <p className="mb-2 text-xs text-slate-300">
                {weightMatches.length ? `${toPersianDigits(weightMatches.length)} محصول طلا تا ${formatWeight(maxWeight)}:` : `محصول طلایی تا ${formatWeight(maxWeight)} نیست.`}
              </p>
              {weightMatches.length > 0 && (
                <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {weightMatches.map(product => (
                    <li key={product.id} className="shrink-0">
                      <button type="button" onClick={() => setQuickViewProduct(product)} aria-label={`${product.title}، ${formatWeight(product.weight)}`}
                        className="flex w-20 flex-col items-center gap-1 rounded-xl border border-[#D4AF37]/25 bg-white p-1.5 text-center hover:border-[#D4AF37]/60">
                        <img src={sizedImage(product.images?.[0] || '', 240)} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-16 w-16 rounded-lg object-cover" />
                        <span className="w-full truncate text-[10px] font-bold text-white">{product.title}</span>
                        <span className="text-[10px] text-[#D4AF37]">{formatWeight(product.weight)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        {/* Product Grid */}
        {productsLoading && products.length === 0 ? (
          loadingList
            ? <div dangerouslySetInnerHTML={{ __html: loadingList }} />
            : <div role="status" className="text-center py-20 text-slate-400">در حال دریافت محصولات...</div>
        ) : productsError && products.length === 0 ? (
          <div role="status" className="text-center py-20 text-slate-400">
            <p>{productsError}</p>
            <button onClick={() => void refreshProducts()} className="mt-4 text-[#D4AF37]">تلاش دوباره</button>
          </div>
        ) : filteredProducts.length > 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
            {filteredProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onQuickView={(p) => setQuickViewProduct(p)}
              />
            ))}
          </div>
        ) : (
          <div className="text-center py-20 bg-[#081224]/60 border border-[#D4AF37]/20 rounded-3xl p-8">
            <Layers className="w-12 h-12 text-slate-600 mx-auto mb-3" />
            <h3 className="text-lg font-bold text-white mb-1">محصولی با این مشخصات یافت نشد</h3>
            <p className="text-sm text-slate-400 max-w-md mx-auto mb-6">
              می‌توانید فیلترهای جستجو یا رده وزنی را تغییر دهید تا نتایج بیشتری مشاهده کنید.
            </p>
            <button
              onClick={clearAllFilters}
              className="bg-[#D4AF37] text-slate-950 font-bold px-6 py-2.5 rounded-xl text-xs hover:brightness-110 transition-all shadow-md"
            >
              مشاهده همه محصولات
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
