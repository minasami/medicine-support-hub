import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Link, useRoute } from "wouter";
import { AlertCircle, ArrowLeft, Share2, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MedicineWebEnrichmentPanel } from "@/components/medicine-web-enrichment-panel";
import { ProductActionCard } from "@/components/product-action-card";
import { useLanguage } from "@/lib/i18n";
import { shareDrugLink } from "@/lib/share-links";
import { PackshotFrame } from "@/components/packshot-frame";
import {
  alternativesCollectionUrl,
  companyCollectionUrl,
  encyclopediaFilteredUrl,
  genericCollectionUrl,
  isNameKeyedCatalogId,
  isPlaceholderCatalogProduct,
  isSyntheticStaticCatalogId,
  parseNameKeyedCatalogId,
} from "@/lib/catalog-links";
import { isLikelyWhoEssential, searchWhoEmlLocal } from "@/lib/medicine-aggregator";
import { scoreProductFields } from "@/lib/arabic-fuzzy-match";
import {
  fetchMedicineByCanonicalId,
  fetchMedicineByName,
  fetchMedicinesPage,
  type MedicineListItem,
} from "@/lib/medicines-appwrite-page";
import { mergeProductWithSession } from "@/lib/session-medicine-enrichment";
import { PlatformAdminProductMenu } from "@/components/platform-admin-product-menu";

type Product = {
  id: string;
  canonical_id?: number;
  name_en?: string | null;
  name_ar?: string | null;
  scientific_name?: string | null;
  manufacturer?: string | null;
  drug_class?: string | null;
  dosage_form?: string | null;
  route?: string | null;
  indications?: string | null;
  description?: string | null;
  price_egp?: number | null;
  image_url?: string | null;
  barcode?: string | null;
  [key: string]: unknown;
};

function fromAppwriteItem(item: MedicineListItem): Product {
  return {
    id: item.$id || String(item.canonical_id),
    canonical_id: item.canonical_id,
    name_en: item.name_en,
    name_ar: item.name_ar,
    scientific_name: item.scientific_name,
    manufacturer: item.manufacturer,
    drug_class: item.drug_class,
    dosage_form: item.dosage_form,
    route: item.route,
    price_egp: item.current_price_egp,
    image_url: item.image_url,
    barcode: item.barcode,
    id_source: item.id_source,
    description: item.description,
    is_hidden: item.is_hidden,
    merged_into_id: item.merged_into_id,
    merged_into_canonical_id: item.merged_into_canonical_id,
  };
}
