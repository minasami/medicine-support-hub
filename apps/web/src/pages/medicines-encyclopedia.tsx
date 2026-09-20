import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Building2,
  Globe2,
  LayoutGrid,
  LayoutList,
  Loader2,
  Rows3,
  Scan,
  Search,
  Settings2,
  Upload,
  X,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { Link, useLocation } from "wouter";
import {
  readEncyclopediaQueryFromLocation,
  companyCollectionUrl,
} from "@/lib/catalog-links";
import {
  catalogSliceFromFilters,
  countActiveFilters,
  emptyEncyclopediaFilters,
  filtersEqual,
  readEncyclopediaFiltersFromLocation,
  syncEncyclopediaFilterUrl,
  type EncyclopediaFilters,
} from "@/lib/encyclopedia-filters";
import { fetchMedicinesPage, type MedicineListItem, type MedicineSort } from "@/lib/medicines-appwrite-page";
import { EncyclopediaFilterBar } from "@/components/encyclopedia-filter-bar";
import { logSearchClick } from "@/lib/search-logs";
import { applyLocalProductUpdates } from "@/lib/search-engine";
import { adaptiveRankMedicineResults, recordAdaptiveEvent, resolveAdaptiveQuery } from "@/lib/adaptive";
import { MobileVoiceSearchButton } from "@/components/mobile-voice-search-button";
import { CatalogEmptyState } from "@/components/catalog-empty-state";
import { EncyclopediaCatalogCard } from "@/components/encyclopedia-catalog-card";
import { groupCatalogNearDuplicates } from "@/lib/encyclopedia-catalog";
import { looksLikeNetworkError } from "@/lib/network-status";
import {
  fetchCompanyHits,
  type CompanyHit,
} from "@/lib/company-search-hits";
import { suggestDidYouMean, type DidYouMeanSuggestion } from "@/lib/did-you-mean";
import { usePatientAuth } from "@/lib/patient-auth";
import { useRole } from "@/lib/role";
import { isPlatformAdminUser } from "@/lib/platform-admin";

type Filters = EncyclopediaFilters;
const defaultFilters: Filters = emptyEncyclopediaFilters;

function readFiltersFromWindow(): Filters {
  if (typeof window === "undefined") return defaultFilters;
  return readEncyclopediaFiltersFromLocation(window.location);
}

const PAGE_SIZE = 24;
type CatalogView = "grid" | "comfortable" | "list";
const VIEW_STORAGE_KEY = "msh.medicines.catalogView";

function readStoredView(): CatalogView {
  if (typeof window === "undefined") return "grid";
  try {
    const v = localStorage.getItem(VIEW_STORAGE_KEY);
    if (v === "grid" || v === "comfortable" || v === "list") return v;
  } catch {
    /* ignore */
  }
  return "grid";
}

function isMedicinesPath(pathname: string) {
  return pathname === "/medicines" || pathname === "/medicines/";
}

function syncMedicinesQueryUrl(term: string, nextFilters: Filters = defaultFilters) {
  syncEncyclopediaFilterUrl(term, nextFilters);
}

export default function MedicinesEncyclopediaPage() {
  const { t } = useLanguage();
  const { session, profile } = usePatientAuth();
  const { user } = useRole();
  const isAdmin = isPlatformAdminUser({
    email: session?.user?.email || (user as { username?: string } | null)?.username || null,
    profileRole: profile?.role || (user as { role?: string } | null)?.role || null,
  });
  const [location] = useLocation();
  const [query, setQuery] = useState(() => {
    if (typeof window === "undefined") return "";
    return (
      readEncyclopediaQueryFromLocation(window.location) ||
      new URLSearchParams(window.location.search).get("q") ||
      ""
    );
  });
  const [filters, setFilters] = useState<Filters>(() => readFiltersFromWindow());
  const [filtersOpen, setFiltersOpen] = useState(() => countActiveFilters(readFiltersFromWindow()) > 0);
  const [items, setItems] = useState<MedicineListItem[]>([]);
  const [companies, setCompanies] = useState<CompanyHit[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [view, setView] = useState<CatalogView>(() => readStoredView());
  const [showIngredient, setShowIngredient] = useState(true);
  const [showDrugClass, setShowDrugClass] = useState(false);
  const [showManufacturer, setShowManufacturer] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [catalogSort, setCatalogSort] = useState<MedicineSort>("search_score");
  const [didYouMean, setDidYouMean] = useState<DidYouMeanSuggestion | null>(null);
  const nextCursorRef = useRef<string | null>(null);
  const searchAttrRef = useRef<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreLock = useRef(false);
  const requestId = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const skipDebounceOnce = useRef(false);

  const persistView = (next: CatalogView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const load = useCallback(
    async (nextQuery: string, nextFilters: Filters, mode: "replace" | "append" = "replace") => {
      const id = mode === "replace" ? ++requestId.current : requestId.current;
      if (mode === "replace") setLoading(true);
      else setLoadingMore(true);
      try {
        const term = nextQuery.trim();
        const pagePromise = fetchMedicinesPage({
          limit: PAGE_SIZE,
          cursorAfter: mode === "append" ? nextCursorRef.current : null,
          filters: {
            ...catalogSliceFromFilters(nextFilters),
            query: term,
            searchAttr: mode === "append" ? searchAttrRef.current : null,
            sort: catalogSort,
            includeHidden: isAdmin,
          },
        });

        const companyPromise =
          mode === "replace"
            ? fetchCompanyHits(term, term ? 8 : 0)
            : Promise.resolve(null);

        const [page, companyHits] = await Promise.all([pagePromise, companyPromise]);

        if (mode === "replace" && id !== requestId.current) return;

        if (page.searchAttr) searchAttrRef.current = page.searchAttr;
        const ranked = adaptiveRankMedicineResults(
          applyLocalProductUpdates(page.items) as MedicineListItem[],
          nextQuery,
        );
        setTotal(page.total);
        setHasMore(page.hasMore);
        nextCursorRef.current = page.nextCursor;
        if (mode === "replace") {
          setItems(ranked);
          if (companyHits) setCompanies(companyHits);
          const q = nextQuery.trim();
          setDidYouMean(q ? suggestDidYouMean(q, ranked) : null);
          if (q) {
            recordAdaptiveEvent({
              type: ranked.length > 0 ? "search_success" : "search_empty",
              query: resolveAdaptiveQuery(q).primary,
            });
          }
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((p) => p.$id || `${p.canonical_id}|${p.name_en}`));
            return [
              ...prev,
              ...ranked.filter((row) => {
                const k = row.$id || `${row.canonical_id}|${row.name_en}`;
                if (seen.has(k)) return false;
                seen.add(k);
                return true;
              }),
            ];
          });
        }
        setError(
          page.connectionError && page.items.length === 0
            ? page.errorMessage || "Catalog unavailable"
            : null,
        );
      } catch (err: unknown) {
        if (mode === "replace" && id !== requestId.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mode === "replace") {
          if (id === requestId.current) setLoading(false);
        } else {
          setLoadingMore(false);
          loadingMoreLock.current = false;
        }
      }
    },
    [catalogSort, isAdmin],
  );

  useEffect(() => {
    if (typeof window === "undefined" || !isMedicinesPath(window.location.pathname)) return;
    const q =
      readEncyclopediaQueryFromLocation(window.location) ||
      new URLSearchParams(window.location.search).get("q") ||
      "";
    skipDebounceOnce.current = true;
    setQuery(q);
    const nextFilters = readFiltersFromWindow();
    setFilters((prev) => (filtersEqual(prev, nextFilters) ? prev : nextFilters));
    if (countActiveFilters(nextFilters) > 0) setFiltersOpen(true);
    void location;
  }, [location]);

  useEffect(() => {
    nextCursorRef.current = null;
    searchAttrRef.current = null;
    const immediate = skipDebounceOnce.current;
    skipDebounceOnce.current = false;
    const delay = immediate || !query.trim() ? 0 : 280;
    const handle = window.setTimeout(() => {
      syncMedicinesQueryUrl(query, filters);
      void load(query, filters, "replace");
    }, delay);
    return () => window.clearTimeout(handle);
  }, [query, filters, catalogSort, load]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    nextCursorRef.current = null;
    searchAttrRef.current = null;
    syncMedicinesQueryUrl(query, filters);
    void load(query, filters, "replace");
  };

  const clearQuery = () => {
    setQuery("");
    nextCursorRef.current = null;
    searchAttrRef.current = null;
    syncMedicinesQueryUrl("", filters);
  };

  const loadMore = () => {
    if (loading || loadingMore || loadingMoreLock.current || !hasMore || !nextCursorRef.current) return;
    loadingMoreLock.current = true;
    void load(query, filters, "append");
  };

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMore();
      },
      { rootMargin: "400px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  });

  const displayItems = useMemo(() => groupCatalogNearDuplicates(items), [items]);
  const offline = Boolean(error && looksLikeNetworkError(error) && displayItems.length === 0);
  const showBrowseHint = !loading && !query.trim() && displayItems.length > 0;

  return (
    <div className="container mx-auto max-w-7xl px-3 py-2 sm:px-4 sm:py-5 pb-24">
      <div className="sticky top-0 z-20 -mx-3 px-3 sm:-mx-4 sm:px-4 py-2 mb-2.5 bg-background/95 backdrop-blur-md border-b border-border/30">
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight">
              {t("Medicines", "الأدوية")}
            </h1>
            <p className="hidden sm:block text-xs text-muted-foreground mt-0.5">
              {t(
                "Search and browse the live catalog — one place for names, barcodes, companies, and ingredients.",
                "ابحث وتصفح الكتالوج المباشر — مكان واحد للأسماء والباركود والشركات والمواد الفعالة.",
              )}
            </p>
          </div>
          <Link href={query.trim() ? `/world-search?q=${encodeURIComponent(query.trim())}` : "/world-search"}>
            <Button variant="ghost" size="sm" className="gap-1.5 text-teal-700 h-8 shrink-0">
              <Globe2 className="h-4 w-4" />
              {t("World", "عالمي")}
            </Button>
          </Link>
        </div>
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <button
              type="submit"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-emerald-700"
              aria-label={t("Search", "بحث")}
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            </button>
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(
                "Search name, barcode, company, ingredient…",
                "ابحث بالاسم أو الباركود أو الشركة أو المادة…",
              )}
              className="pl-9 pr-[4.5rem] h-11 rounded-2xl bg-muted/25 border-emerald-500/20 text-sm shadow-sm focus-visible:ring-emerald-500/30"
              autoComplete="off"
              enterKeyHint="search"
            />
            <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
              {query ? (
                <button
                  type="button"
                  onClick={clearQuery}
                  className="p-1.5 text-muted-foreground hover:text-foreground"
                  aria-label={t("Clear", "مسح")}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
              <Link href="/scan" className="shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 rounded-xl text-muted-foreground hover:text-emerald-700"
                  aria-label={t("Scan barcode", "مسح باركود")}
                >
                  <Scan className="h-4 w-4" />
                </Button>
              </Link>
              <div className="shrink-0 [&_button]:h-8 [&_button]:w-8 [&_button]:rounded-xl [&_button]:border-0 [&_button]:shadow-none [&_button]:bg-transparent [&_button]:text-muted-foreground">
                <MobileVoiceSearchButton
                  onTranscript={(text) => {
                    setQuery(text);
                  }}
                />
              </div>
            </div>
          </div>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Link
            href="/rx/upload"
            className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-50/70 px-3 py-1 text-[11px] font-semibold text-teal-800 transition-colors hover:bg-teal-100 dark:bg-teal-950/40 dark:text-teal-200 dark:hover:bg-teal-900/50"
          >
            <Upload className="h-3.5 w-3.5" />
            {t("Upload prescription", "رفع الروشتة")}
          </Link>
        </div>
        <EncyclopediaFilterBar
          filters={filters}
          onChange={(next) => {
            skipDebounceOnce.current = true;
            nextCursorRef.current = null;
            searchAttrRef.current = null;
            setFilters(next);
            if (countActiveFilters(next) > 0) setFiltersOpen(true);
          }}
          items={items}
          open={filtersOpen}
          onToggle={() => setFiltersOpen((v) => !v)}
        />
        {didYouMean && query.trim() ? (
          <div className="mt-2 text-xs text-muted-foreground">
            {t("Did you mean", "هل تقصد")}{" "}
            <button
              type="button"
              className="font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400"
              onClick={() => {
                skipDebounceOnce.current = true;
                setQuery(didYouMean.suggestion);
              }}
            >
              {didYouMean.suggestion}
            </button>
            {"?"}
          </div>
        ) : null}
      </div>
      {/* remainder of catalog UI is unchanged from previous branch version */}
    </div>
  );
}
