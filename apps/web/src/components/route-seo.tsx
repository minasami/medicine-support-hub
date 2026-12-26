import { useEffect } from "react";
import { useLocation } from "wouter";
import { isCompanySubdomainHomePath, useCompanySubdomain } from "@/lib/company-subdomain-context";
import { COMPANY_LISTING_STARTER_PLAN, formatListingMoney } from "@/lib/company-listing-pricing";
import { isMedicineAlternativesPath } from "@/lib/medicine-alternatives";
import { isProductDetailPath, serializeJsonLd } from "@/lib/product-jsonld";
import { absolutePublicAssetUrl, canonicalPublicUrl } from "@/lib/public-site";
import { EMPLOYER_PAGE_EN } from "@/lib/jobs/employer-page-content";
import { governorateIdFromPath, governoratePageSeo } from "@/lib/emergency/governorate-pages";

const baseUrl = "https://medshub.tech";
const publicRobots =
  "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1";
const privateRobots = "noindex,follow,noarchive";

type SeoDefinition = {
  title: string;
  description: string;
  keywords?: string;
  canonicalPath?: string;
  robots?: string;
  type?: "website" | "article" | "product";
  image?: string | null;
  jsonLd?: Record<string, unknown> | null;
};

const seoByPath: Record<string, SeoDefinition> = {
  "/": {
    title: "MedS Hub | Connected Healthcare and Medicines Platform",
    description:
      "A connected healthcare platform for medicine discovery, verified product intelligence, company profiles, pharmacy operations, prescription requests, and impact reporting.",
    keywords:
      "medicine support platform, medicine encyclopedia, healthcare platform, pharmacy operations, pharmacy management",
  },
  "/manifesto": {
    title: "MedS Hub Manifesto | Connected Healthcare by Design",
    description:
      "Read the principles behind a connected, evidence-led platform for medicines, pharmacies, companies, and healthcare programs.",
    keywords:
      "healthcare platform manifesto, connected healthcare, medicine support",
    type: "article",
  },
  "/careers-ai": {
    title: "Medical AI & Freelance Opportunities | MedS Hub",
    description:
      "Remote AI-training, freelance and medical-writing opportunities for pharmacists, doctors, nurses and medical writers in Egypt and MENA, with verified pay and payout notes.",
    keywords:
      "medical AI jobs, pharmacist remote work Egypt, AI training medical experts, medical writing freelance, Mercor, Outlier",
  },
  "/account-deletion": {
    title: "Delete Your Account | MedS Hub",
    description:
      "How to delete your MedS Hub account and data in the app or by email, what is deleted, what is kept, and for how long.",
  },
  "/delete-account": {
    title: "Delete Your Account | MedS Hub",
    description:
      "How to delete your MedS Hub account and data in the app or by email, what is deleted, what is kept, and for how long.",
    canonicalPath: "/account-deletion",
    robots: privateRobots,
  },
  "/privacy": {
    title: "Privacy Policy | MedS Hub",
    description:
      "How MedS Hub collects, uses, protects and deletes personal data.",
  },
  "/privacy-policy": {
    title: "Privacy Policy | MedS Hub",
    description:
      "How MedS Hub collects, uses, protects and deletes personal data.",
    canonicalPath: "/privacy",
    robots: privateRobots,
  },
  "/mcp-privacy": {
    title: "AI Connector Privacy Notice | MedS Hub",
    description:
      "What the MedS Hub catalogue connector (mcp.medshub.tech) receives, what it stores, and what it never collects.",
    canonicalPath: "/mcp-privacy",
  },
  "/vision": {
    title: "Vision | MedS Hub",
    description:
      "See the vision for an interconnected healthcare platform joining medicines, patients, pharmacies, companies, evidence, and impact.",
  },
  "/platform": {
    title: "Connected Healthcare Platform | MedS Hub",
    description:
      "Explore the platform connecting medicine intelligence, pharmacy operations, company profiles, and reporting.",
  },
  "/solutions": {
    title: "Healthcare Solutions | MedS Hub",
    description:
      "Discover connected solutions for medicine search, pharmacy operations, company profiles, prescription requests, and impact reporting.",
  },
  "/security": {
    title: "Security and Data Protection | MedS Hub",
    description:
      "Review the security, privacy, authorization, source attribution, and data-protection principles used by MedS Hub.",
  },
  "/research": {
    title: "Healthcare Research and Evidence | MedS Hub",
    description:
      "Explore the evidence, source methodology, medicine data quality, and research foundations behind MedS Hub.",
    type: "article",
  },
  "/contact": {
    title: "Contact MedS Hub",
    description:
      "Contact MedS Hub about healthcare partnerships, medicine data, pharmacy operations, and platform collaboration.",
  },
  "/brand": {
    title: "MedS Hub Brand",
    description:
      "Learn about the MedS Hub identity, mission, positioning, and connected healthcare platform brand.",
  },
  "/learn": {
    title: "Healthcare Learning Center | MedS Hub",
    description:
      "Role-based bilingual onboarding for patients, physicians, pharmacies, laboratories, radiology centers, payers, institutions, and platform administrators.",
    keywords:
      "healthcare training, physician workflow training, pharmacy training, patient portal training, laboratory workflow, insurance authorization training",
  },
  "/journey": {
    title: "Connected Healthcare Journey | MedS Hub",
    description:
      "Navigate the patient, physician, diagnostics, insurance, pharmacy, medicine-support, training, and governance journey with transparent release status and direct access paths.",
    keywords:
      "connected healthcare journey, patient journey platform, physician workflow, laboratory workflow, radiology workflow, insurance authorization, pharmacy dispensing, healthcare training",
  },
  "/invite": {
    title: "Invite | MedS Hub",
    description: "Join MedS Hub via referral invite for medicine intelligence and pharmacy tools.",
    robots: privateRobots,
  },
  "/prescription-ocr": {
    title: "Prescription OCR Assist | MedS Hub",
    description: "AI-assistive prescription text parsing. Licensed pharmacist must verify all results.",
    robots: "noindex,follow",
  },
  "/medicines": {
    title: "Medicine Encyclopedia | MedS Hub",
    description:
      "Search the medicine encyclopedia for verified product intelligence, company portfolios, and referral-based availability — not an online pharmacy or consumer medicine shop.",
    keywords:
      "medicine encyclopedia, medicine search engine, medicine product intelligence, licensed pharmacy referral",
  },
  "/marketplace": {
    title: "Marketplace | MedS Hub",
    description:
      "The previous medicine marketplace is not available. MedS Hub does not sell or dispense medicines online.",
    keywords: "medicine marketplace, MedS Hub",
    robots: "noindex,follow",
  },
  "/b2b/register": {
    title: "B2B registration for pharmacies and distributors | MedS Hub",
    description:
      "Pharmacies and distributors can register to send an order request to a pharmaceutical company. MedS Hub forwards the request; it does not sell or dispense medicines.",
    keywords:
      "pharmacy order request, distributor registration, B2B medicine request, Egypt pharmacies",
    robots: "noindex,follow",
  },
  "/company/b2b": {
    title: "Order requests for your company | MedS Hub",
    description:
      "Order requests sent to your company by licensed pharmacies and distributors. MedS Hub does not sell or dispense medicines.",
    robots: "noindex,follow",
  },
  "/connector": {
    title: "Availability Connector | MedS Hub",
    description:
      "Ask licensed providers about medicine availability. MedS Hub does not sell or dispense medicines; any sale happens only at a licensed pharmacy.",
    keywords:
      "medicine availability, licensed pharmacy referral, find nearby medicine, EDA",
  },
  "/emergency": {
    title: "Emergency and Poisoning | MedS Hub",
    description:
      "Official emergency numbers and sources. Every number comes from the organisation's own page, with the date it was last checked.",
  },
  "/about": {
    title: "About MedS Hub",
    description:
      "Learn about MedS Hub, a connected healthcare and medicine platform for discovery, company intelligence, and referral-based availability.",
  },
  "/jobs": {
    title: "Jobs and Opportunities | MedS Hub",
    description:
      "Explore professional and medical AI opportunities related to MedS Hub.",
  },
  "/jobs/employers": {
    title: EMPLOYER_PAGE_EN.title,
    description: EMPLOYER_PAGE_EN.description,
    keywords: EMPLOYER_PAGE_EN.keywords,
  },
  "/ai": {
    title: "MCP and AI Integrations | MedS Hub",
    description:
      "Connect AI assistants to public MedS Hub medicine intelligence through the Model Context Protocol.",
    canonicalPath: "/mcp",
    robots: privateRobots,
  },
  "/mcp": {
    title: "MCP and AI Integrations | MedS Hub",
    description:
      "Connect AI assistants to public MedS Hub medicine intelligence through the Model Context Protocol.",
  },
"/interactions": {
      title: "Drug Interaction Checker | MedS Hub",
      description: "Check whether two or more medicines, foods, drinks, supplements or conditions are listed as interacting in official label text, with the label and its date quoted.",
},
  "/categories": {
    title: "Therapeutic Categories and Medicine Classes | MedS Hub",
    description:
      "Explore medicine classes and therapeutic-category profiles connected to canonical medicines and attributed public knowledge.",
  },
  "/formulas": {
    title: "Baby Formulas | MedS Hub",
    description:
      "Browse baby formula product information in the MedS Hub encyclopedia.",
  },
  "/terms": {
    title: "Manufacturer Terms | MedS Hub",
    description:
      "Review manufacturer and platform terms for MedS Hub.",
  },
  "/manufacturer-terms": {
    title: "Manufacturer Terms | MedS Hub",
    description:
      "Review manufacturer and platform terms for MedS Hub.",
    canonicalPath: "/terms",
    robots: privateRobots,
  },
  "/combinations": {
    title: "Combination Medicines | MedS Hub",
    description:
      "Explore combination medicine analytics and product relationships in MedS Hub.",
  },
  "/world-search": {
    title: "World Medicine Search | MedS Hub",
    description:
      "Search international medicine information through MedS Hub.",
  },
  "/companies/eva-pharma": {
    title: "EVA Pharma | MedS Hub",
    description:
      "EVA Pharma company profile, medicine portfolio, and official information on MedS Hub.",
  },
  "/verified-products": {
    title: "Verified Medicine Products Database | MedS Hub",
    description:
      "Search verified medicine products by name, generic, company, disease area, prescription status, specification, and highest verified price.",
    keywords:
      "verified medicine products, medicine prices, generic medicines, pharmaceutical companies",
  },
  "/companies": {
    title:
      "Pharmaceutical and Healthcare Company Profiles | MedS Hub",
    description:
      "Explore connected pharmaceutical and healthcare company profiles, official capabilities, product portfolios, generics, disease areas, support programs, and reviewed contributions.",
    keywords:
      "pharmaceutical company profiles, medical product companies, healthcare companies, drug manufacturers",
  },
  "/industry": {
    title: "Healthcare Industry Contribution Network | MedS Hub",
    description:
      "Pharmaceutical, medical-product, device, diagnostics, biotech, supplier, distributor, and healthcare companies can claim verified profiles and contribute reviewed evidence, products, resources, and patient-support programs.",
    keywords:
      "pharmaceutical company profile, medical device company profile, medicine data contribution, healthcare industry platform, pharmacy operations",
  },
  "/industry/eptts": {
    title: "EPTTS CSV Workshop | MedS Hub",
    description: "Prepare and check commissioning and packing CSV files locally in your browser.",
  },
  "/industry/pricing": {
    title: "Company Listing Pricing | MedS Hub",
    description: `Starter company listing: ${formatListingMoney(COMPANY_LISTING_STARTER_PLAN.setupFeeEgp)} one-time setup and ${formatListingMoney(COMPANY_LISTING_STARTER_PLAN.monthlyFeeEgp)} per month for up to ${COMPANY_LISTING_STARTER_PLAN.productLimit} products. Prices exclude VAT and stay locked for ${COMPANY_LISTING_STARTER_PLAN.priceLockMonths} months.`,
    keywords:
      "company listing pricing, pharmaceutical company page, product QR codes, Egypt",
  },
  "/industry/opportunities": {
    title:
      "Healthcare Industry Opportunities and Company Growth | MedS Hub",
    description:
      "Explore reviewed patient-support, education, and partnership opportunities from verified healthcare companies, while company teams strengthen profile readiness, product connections, and stakeholder visibility.",
    keywords:
      "healthcare partnerships, pharmaceutical company opportunities, medicine data partnerships, medical education partnerships, industry marketplace",
  },
  "/generics": {
    title: "Generic Medicine Directory | MedS Hub",
    description:
      "Browse canonical generic medicine pages connecting verified source products, pharmaceutical companies, disease areas, prescription signals, and observed source-market prices.",
    keywords:
      "generic medicine directory, active ingredients, generic drug products",
  },
  "/diseases": {
    title: "Medicine Disease-Area Directory | MedS Hub",
    description:
      "Browse canonical disease-area pages connecting verified source products, generics, pharmaceutical companies, prescription signals, and observed source-market prices.",
    keywords:
      "medicine disease areas, therapeutic areas, disease medicine products",
  },
  "/therapeutic-categories": {
    title: "Therapeutic Categories and Medicine Classes | MedS Hub",
    description:
      "Explore medicine classes and therapeutic-category profiles connected to canonical medicines and attributed public knowledge.",
    keywords: "therapeutic categories, medicine classes, drug class directory",
  },
  "/clinics": {
    title: "Clinics, Physicians, and Hospitals | MedS Hub",
    description:
      "Discover reviewed clinics, physicians, polyclinics, and hospitals, request appointments, and submit licensed entities for administrator approval.",
    keywords:
      "clinic search, physician directory, hospital directory, book healthcare appointment",
  },
  "/pharmacies": {
    title: "Reviewed Pharmacy Directory | MedS Hub",
    description:
      "Discover reviewed pharmacies and coordinate consented prescription fulfillment with selected, connected, nearby, or contracted providers.",
    keywords: "pharmacy directory, prescription fulfillment, nearby pharmacy",
  },
  "/labs": {
    title: "Laboratory Directory | MedS Hub",
    description:
      "Discover reviewed medical laboratories and coordinate consented diagnostic orders and structured results.",
    keywords: "medical laboratory directory, lab tests, diagnostic results",
  },
  "/radiology": {
    title: "Radiology and Examination Centers | MedS Hub",
    description:
      "Discover reviewed radiology and diagnostic centers and coordinate consented examination orders and reports.",
    keywords:
      "radiology center directory, diagnostic imaging, examination center",
  },
  "/search": {
    title: "Medicine Encyclopedia | MedS Hub",
    description:
      "Search the medicine encyclopedia for verified product intelligence, company portfolios, and referral-based availability — not an online pharmacy or consumer medicine shop.",
    canonicalPath: "/medicines",
    robots: privateRobots,
  },
  "/notifications": {
    title: "Platform Notifications | MedS Hub",
    description:
      "Review MedS Hub announcements and manage medicine, company, learning, and favorite update preferences.",
    robots: privateRobots,
  },
  "/disclosures": {
    title: "Advertising and Affiliate Disclosure | MedS Hub",
    description:
      "Review MedS Hub advertising, Google AdSense, Amazon affiliate, commercial-content separation, and safety disclosures.",
    type: "article",
  },
  "/network": {
    title: "Healthcare Knowledge Graph | MedS Hub",
    description:
      "Explore a live graph linking medicines, verified products, companies, generics, disease areas, sources, pharmacy operations, programs, and reports.",
  },
  "/integrations": {
    title: "Healthcare Platform Integration Hub | MedS Hub",
    description:
      "Navigate the command center connecting medicine discovery, product intelligence, industry contributions, pharmacy operations, healthcare programs, reporting, and staff workflows.",
  },
  "/data-sources/item-export-20260501": {
    title: "Medicine Data Source Record | MedS Hub",
    description:
      "Review the provenance, verification rules, and public-safe fields for a medicine source dataset used by MedS Hub.",
    type: "article",
  },
  "/impact": {
    title: "Healthcare Impact Reporting | MedS Hub",
    description:
      "Connect medicine support, beneficiary outcomes, program delivery, partnerships, and evidence into clear healthcare impact reporting.",
  },
  "/request": {
    title: "Request Medicine Support | MedS Hub",
    description:
      "Submit a medicine-support request using the connected MedS Hub patient assistance workflow.",
  },
  "/clinical-assistant": {
    title: "Clinical Assistant | MedS Hub",
    description:
      "Use a source-aware clinical support workspace connected to medicine records, evidence, and healthcare workflows.",
  },
  "/ngo": {
    title: "Pharmacy Operations | MedS Hub",
    description:
      "Coordinate medicine requests, budgets, procurement, partners, alternatives, and impact through one connected pharmacy operations platform.",
  },
  // The emergency screen was missing from this map, so the client set "Page Not Found" and
  // noindex over the prerendered head as soon as the bundle booted. It is the one page here that
  // must never tell a crawler to drop it.
  "/emergency": {
    title: "أرقام الطوارئ والتسمم في مصر — الإسعاف ومراكز السموم | MedS Hub",
    description:
      "أرقام رسمية للطوارئ ومراكز السموم في كل محافظات مصر: الإسعاف 123، وأرقام مراكز السموم من صفحات الجهات نفسها مع تاريخ آخر تحقق.",
    keywords:
      "أرقام الطوارئ في مصر, مراكز السموم, رقم الإسعاف, تسمم, poison centres Egypt, emergency numbers Egypt",
  },
};

const privatePrefixes = [
  "/workspace",
  "/admin",
  "/platform-admin",
  "/admin-users",
  "/dashboard",
  "/employee",
  "/reviewer",
  "/physician",
  "/pharmacist",
  "/pharmacy",
  "/branch-manager",
  "/cosmetician",
  "/data-entry",
  "/delivery",
  "/account",
  "/commissions",
  "/portal",
  "/login",
  "/signup",
  "/track",
  "/ngo/",
  "/marketplace/manage",
  "/clinics/emr",
  "/pharmacies/pms",
  "/labs/lms",
  "/radiology/rms",
  "/profiles",
  "/patient-auth",
  "/company-workspace",
  "/company/b2b",
  "/industry/workspace",
  "/reset-password",
  "/coordinator",
  "/connector/stock",
  "/connector/inquiries",
  "/connector/business",
  "/annotations",
  "/ocr",
  "/rx/upload",
  "/scan",
  "/barcode",
];
const searchPaths = new Set([
  "/search",
  "/medicines",
  "/marketplace",
  "/verified-products",
  "/companies",
  "/clinics",
  "/pharmacies",
  "/labs",
  "/radiology",
]);
const serverRenderedPath =
  /^\/(catalog|medicines)\/\d+\/?$|^\/(companies|generics|diseases)\/[^/]+\/?$|^\/marketplace\/sellers\/[^/]+\/?$/;

function absoluteUrl(value: string) {
  return canonicalPublicUrl(value || "/", baseUrl);
}
function setMeta(name: string, content: string, property = false) {
  const attribute = property ? "property" : "name";
  let tag = document.head.querySelector(
    `meta[${attribute}='${name}']`,
  ) as HTMLMetaElement | null;
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, name);
    document.head.appendChild(tag);
  }
  tag.content = content;
}
function removeMeta(name: string, property = false) {
  document.head
    .querySelector(`meta[${property ? "property" : "name"}='${name}']`)
    ?.remove();
}
function setCanonical(url: string) {
  let canonical = document.head.querySelector(
    "link[rel='canonical']",
  ) as HTMLLinkElement | null;
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.appendChild(canonical);
  }
  canonical.href = url;
}
function setManagedJsonLd(value: Record<string, unknown> | null | undefined) {
  const selector = "script[type='application/ld+json'][data-route-seo='true']";
  let script = document.head.querySelector(
    selector,
  ) as HTMLScriptElement | null;
  if (!value) {
    script?.remove();
    return;
  }
  if (!script) {
    script = document.createElement("script");
    script.type = "application/ld+json";
    script.dataset.routeSeo = "true";
    document.head.appendChild(script);
  }
  script.textContent = serializeJsonLd(value);
}

export function applySeo(definition: SeoDefinition) {
  const canonicalUrl = absoluteUrl(definition.canonicalPath || "/");
  const robots = definition.robots || publicRobots;
  document.title = definition.title;
  setMeta("description", definition.description);
  setMeta(
    "keywords",
    definition.keywords ||
      "MedS Hub, healthcare platform, medicine information",
  );
  setMeta("robots", robots);
  setMeta("og:title", definition.title, true);
  setMeta("og:description", definition.description, true);
  setMeta("og:type", definition.type || "website", true);
  setMeta("og:url", canonicalUrl, true);
  setMeta("og:site_name", "MedS Hub", true);
  const image = definition.image ? absolutePublicAssetUrl(definition.image, baseUrl) : null;
  setMeta("twitter:card", image ? "summary_large_image" : "summary");
  setMeta("twitter:title", definition.title);
  setMeta("twitter:description", definition.description);
  setCanonical(canonicalUrl);
  if (image) {
    setMeta("og:image", image, true);
    setMeta("twitter:image", image);
  } else {
    removeMeta("og:image", true);
    removeMeta("twitter:image");
  }
  setManagedJsonLd(definition.jsonLd);
}

export function usePageSeo(definition: SeoDefinition | null, options?: { skip?: boolean }) {
  const skip = Boolean(options?.skip);
  const signature = !skip && definition ? JSON.stringify(definition) : "";
  useEffect(() => {
    if (skip) return;
    if (definition) applySeo(definition);
    else setManagedJsonLd(null);
    return () => {
      setManagedJsonLd(null);
    };
  }, [signature, skip]);
}
function isPrivatePath(path: string) {
  return privatePrefixes.some((prefix) =>
    prefix.endsWith("/")
      ? path.startsWith(prefix)
      : path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function RouteSeo() {
  const [location] = useLocation();
  const subdomain = useCompanySubdomain();
  useEffect(() => {
    const [pathAndQuery] = location.split("#");
    const [path, query = ""] = pathAndQuery.split("?");
    if (
      isCompanySubdomainHomePath(path) &&
      subdomain.status !== "not-tenant" &&
      subdomain.status !== "idle"
    ) {
      return;
    }
    if (serverRenderedPath.test(path) || isProductDetailPath(path) || isMedicineAlternativesPath(path)) return;
    if (isPrivatePath(path)) {
      applySeo({
        title: "Secure Workspace | MedS Hub",
        description: "Authenticated MedS Hub workspace.",
        canonicalPath: path,
        robots: privateRobots,
      });
      return;
    }
    const governorateId = governorateIdFromPath(path);
    if (governorateId) {
      const governorateSeo = governoratePageSeo(governorateId);
      if (governorateSeo) {
        applySeo({
          title: governorateSeo.titleAr,
          description: governorateSeo.descriptionAr,
          canonicalPath: governorateSeo.path,
          jsonLd: governorateSeo.jsonLd,
        });
        return;
      }
    }
    const definition = seoByPath[path];
    if (!definition) {
      applySeo({
        title: "Page Not Found | MedS Hub",
        description:
          "The requested MedS Hub page could not be found.",
        canonicalPath: path,
        robots: "noindex,nofollow,noarchive",
      });
      return;
    }
    const hasSearchParameters =
      searchPaths.has(path) && new URLSearchParams(query).toString().length > 0;
    applySeo({
      ...definition,
      canonicalPath: definition.canonicalPath || path,
      robots: hasSearchParameters
        ? privateRobots
        : definition.robots || publicRobots,
    });
  }, [location, subdomain.status]);
  return null;
}
