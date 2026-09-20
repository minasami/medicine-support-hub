import { Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import type { MedicineListItem } from "@/lib/medicines-appwrite-page";

export type EncyclopediaFilters = {
  manufacturer: string;
  drugClass: string;
  route: string;
  category: string;
  scientificName: string;
  dosageForm: string;
  verifiedOnly: boolean;
  medCareOnly: boolean;
};

export const emptyEncyclopediaFilters: EncyclopediaFilters = {
  manufacturer: "",
  drugClass: "",
  route: "",
  category: "",
  scientificName: "",
  dosageForm: "",
  verifiedOnly: false,
  medCareOnly: false,
};

function uniqueField(items: MedicineListItem[], key: keyof MedicineListItem, limit = 40): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of items) {
    const raw = String(row[key] || "").trim();
    if (!raw) continue;
    const k = raw.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(raw);
    if (out.length >= limit) break;
  }
  return out.sort((a, b) => a.localeCompare(b));
}

export function countActiveFilters(f: EncyclopediaFilters): number {
  let n = 0;
  if (f.manufacturer.trim()) n++;
  if (f.scientificName.trim()) n++;
  if (f.drugClass.trim()) n++;
  if (f.route.trim()) n++;
  if (f.dosageForm.trim()) n++;
  if (f.category.trim()) n++;
  if (f.verifiedOnly) n++;
  if (f.medCareOnly) n++;
  return n;
}

export function EncyclopediaFilterBar({
  filters,
  onChange,
  items,
  open,
  onToggle,
}: {
  filters: EncyclopediaFilters;
  onChange: (next: EncyclopediaFilters) => void;
  items: MedicineListItem[];
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useLanguage();
  const active = countActiveFilters(filters);
  const companies = uniqueField(items, "manufacturer");
  const inns = uniqueField(items, "scientific_name");
  const classes = uniqueField(items, "drug_class");
  const routes = uniqueField(items, "route");
  const forms = uniqueField(items, "dosage_form");
  const categories = uniqueField(items, "category");

  const set = (patch: Partial<EncyclopediaFilters>) => onChange({ ...filters, ...patch });

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onToggle}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${
            open || active
              ? "border-teal-500/40 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200"
              : "border-border bg-background text-muted-foreground"
          }`}
        >
          <Filter className="h-3.5 w-3.5" />
          {t("Filters", "تصفية")}
          {active ? <span className="rounded-full bg-teal-700 px-1.5 text-[10px] text-white">{active}</span> : null}
        </button>
        {filters.manufacturer ? (
          <Chip label={`${t("Company", "الشركة")}: ${filters.manufacturer}`} onClear={() => set({ manufacturer: "" })} />
        ) : null}
        {filters.scientificName ? (
          <Chip label={`${t("INN", "المادة الفعالة")}: ${filters.scientificName}`} onClear={() => set({ scientificName: "" })} />
        ) : null}
        {filters.drugClass ? (
          <Chip label={`${t("Class", "الفئة")}: ${filters.drugClass}`} onClear={() => set({ drugClass: "" })} />
        ) : null}
        {filters.route ? (
          <Chip label={`${t("Route", "طريق الإعطاء")}: ${filters.route}`} onClear={() => set({ route: "" })} />
        ) : null}
        {filters.dosageForm ? (
          <Chip label={`${t("Form", "الشكل")}: ${filters.dosageForm}`} onClear={() => set({ dosageForm: "" })} />
        ) : null}
        {filters.category ? (
          <Chip label={`${t("Category", "التصنيف")}: ${filters.category}`} onClear={() => set({ category: "" })} />
        ) : null}
        {filters.verifiedOnly ? (
          <Chip label={t("Verified", "موثّق")} onClear={() => set({ verifiedOnly: false })} />
        ) : null}
        {filters.medCareOnly ? (
          <Chip label="Med-Care" onClear={() => set({ medCareOnly: false })} />
        ) : null}
        {active ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-full px-2 text-[11px]"
            onClick={() => onChange(emptyEncyclopediaFilters)}
          >
            {t("Clear filters", "مسح التصفية")}
          </Button>
        ) : null}
      </div>

      {open ? (
        <div className="grid gap-2 rounded-2xl border bg-card/70 p-3 sm:grid-cols-2 lg:grid-cols-3">
          <FilterField
            id="enc-company"
            label={t("Company", "الشركة")}
            value={filters.manufacturer}
            onChange={(v) => set({ manufacturer: v })}
            options={companies}
            placeholder={t("EVA, Novartis…", "إيفا، نوفارتس…")}
          />
          <FilterField
            id="enc-inn"
            label={t("INN / active ingredient", "المادة الفعالة")}
            value={filters.scientificName}
            onChange={(v) => set({ scientificName: v })}
            options={inns}
            placeholder={t("Paracetamol, Insulin…", "باراسيتامول، إنسولين…")}
          />
          <FilterField
            id="enc-class"
            label={t("Drug class", "الفئة الدوائية")}
            value={filters.drugClass}
            onChange={(v) => set({ drugClass: v })}
            options={classes}
            placeholder={t("Antibiotic, NSAID…", "مضاد حيوي…")}
          />
          <FilterField
            id="enc-route"
            label={t("Route", "طريق الإعطاء")}
            value={filters.route}
            onChange={(v) => set({ route: v })}
            options={routes}
            placeholder={t("Oral, injection…", "فموي، حقن…")}
          />
          <FilterField
            id="enc-form"
            label={t("Dosage form", "الشكل الصيدلاني")}
            value={filters.dosageForm}
            onChange={(v) => set({ dosageForm: v })}
            options={forms}
            placeholder={t("Tablet, syrup, cream…", "أقراص، شراب، كريم…")}
          />
          <FilterField
            id="enc-cat"
            label={t("Category", "التصنيف")}
            value={filters.category}
            onChange={(v) => set({ category: v })}
            options={categories}
            placeholder={t("Human, supplement…", "بشري، مكمل…")}
          />
          <div className="flex flex-wrap items-end gap-2">
            <label className="inline-flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={filters.verifiedOnly}
                onChange={(e) => set({ verifiedOnly: e.target.checked })}
              />
              {t("Verified only", "الموثّق فقط")}
            </label>
            <label className="inline-flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={filters.medCareOnly}
                onChange={(e) => set({ medCareOnly: e.target.checked })}
              />
              Med-Care
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Chip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-teal-500/30 bg-teal-50/80 px-2 py-0.5 text-[11px] text-teal-900 dark:bg-teal-950/50 dark:text-teal-100"
    >
      <span className="truncate">{label}</span>
      <X className="h-3 w-3 shrink-0" />
    </button>
  );
}

function FilterField({
  id,
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder: string;
}) {
  return (
    <label className="grid gap-1 text-[11px] font-medium text-muted-foreground">
      {label}
      <Input
        list={`${id}-list`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 rounded-xl text-sm font-normal text-foreground"
      />
      <datalist id={`${id}-list`}>
        {options.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>
    </label>
  );
}
