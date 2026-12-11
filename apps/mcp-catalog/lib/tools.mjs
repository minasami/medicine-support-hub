import {
  DISCLAIMER,
  mapMedicine,
  mapCompany,
  searchMedicines,
  resolveMedicine,
  findAlternatives,
  searchCompanies,
  findCompanyProfile,
  findCompanyCandidates,
} from "./catalog.mjs";

export const SERVER = {
  name: "meds-hub-catalog",
  title: "MedS Hub Catalog",
  version: "1.0.0",
  description:
    "Read-only search over the public MedS Hub catalog of Egyptian medicines: brands, Arabic names, active ingredients, indicative EGP prices and the companies behind them.",
};

export const INSTRUCTIONS = [
  "MedS Hub is a public catalog of medicines sold in Egypt (about 85,000 product records) with indicative EGP prices, active ingredients and manufacturer/company data.",
  "Use search_medicines for any brand, Arabic name or active-ingredient question; get_medicine when you already have an id from a previous result; find_alternatives for same-active-ingredient price comparisons; search_companies and get_company for the companies behind a product.",
  "Always pass the disclaimer when you quote a price, and never state a price the tool did not return. Catalog prices are indicative and are not a pharmacy quote or medical advice.",
  "These tools are read-only and hold no patient data and no account data.",
].join(" ");

const annotations = (title) => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});

export const TOOLS = [
  {
    name: "search_medicines",
    title: "Search medicines",
    annotations: annotations("Search medicines"),
    description:
      "Search the MedS Hub Egyptian medicine catalog by brand name (English or Arabic) or by active ingredient (INN), e.g. 'Panadol Extra', 'بنادول', 'paracetamol', 'controloc 40mg'. Returns matching products with strength, form, company, indicative price in EGP and a catalog link.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, description: "Brand, Arabic name, active ingredient, or an 8-14 digit barcode." },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 8, description: "Maximum products to return." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_medicine",
    title: "Get one medicine",
    annotations: annotations("Get one medicine"),
    description:
      "Get one catalog product by the id returned from search_medicines (or its MedS Hub document id, barcode or exact brand name). Returns price, company, active ingredient, strength, form, category and the company profile behind the product.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", minLength: 1, description: "Product id from a previous result." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "find_alternatives",
    title: "Find alternatives",
    annotations: annotations("Find alternatives"),
    description:
      "List other catalog products with the same active ingredient (same INN), cheapest first, with prices and companies. Same-dosage-form products are marked. Use for 'what else has the same ingredient and what does it cost'.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 1, description: "Product id from a previous result." },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 10 },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_companies",
    title: "Search companies",
    annotations: annotations("Search companies"),
    description:
      "Search the MedS Hub company directory (Egyptian and multinational pharma companies) by name. Returns product counts, catalog price range and the company page link.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, description: "Company name, e.g. 'EVA Pharma', 'GSK'." },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 8 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_company",
    title: "Get one company",
    annotations: annotations("Get one company"),
    description:
      "Get one company profile by its MedS Hub slug (from a product result or search_companies): product counts, catalog price range, origin, verification status and the company page link.",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", minLength: 1, description: "Company slug from a previous result." } },
      required: ["slug"],
      additionalProperties: false,
    },
  },
];

function ok(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function fail(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}

export async function callTool(name, args = {}) {
  switch (name) {
    case "search_medicines": {
      const { strategy, rows, partial } = await searchMedicines(args.query, args.limit ?? 8);
      return ok({
        query: args.query,
        count: rows.length,
        match: strategy,
        partial_results: partial || undefined,
        results: rows,
        disclaimer: DISCLAIMER,
      });
    }
    case "get_medicine": {
      const doc = await resolveMedicine(args.id);
      if (!doc) return fail(`No product found in the MedS Hub catalog for "${args.id}".`);
      const product = mapMedicine(doc);
      const exact = await findCompanyProfile({ slug: doc.company_slug });
      const companies = exact ? [mapCompany(exact)] : await findCompanyCandidates(doc.manufacturer, 3);
      return ok({
        found: true,
        product,
        companies,
        company_match_note: exact
          ? "Linked from the product's company slug."
          : "Matched by company name against the MedS Hub company directory; catalog manufacturer labels vary in spelling.",
        disclaimer: DISCLAIMER,
      });
    }
    case "find_alternatives": {
      const doc = await resolveMedicine(args.id);
      if (!doc) return fail(`No product found in the MedS Hub catalog for "${args.id}".`);
      const target = mapMedicine(doc);
      const { ingredient, scope, rows, total_same_ingredient } = await findAlternatives(doc, args.limit ?? 10);
      if (!ingredient) return ok({ product: target, ingredient: null, count: 0, alternatives: [], note: "This product has no active ingredient recorded in the catalog.", disclaimer: DISCLAIMER });
      return ok({
        product: target,
        ingredient,
        scope,
        count: rows.length,
        total_same_ingredient,
        alternatives: rows,
        note: "Same active ingredient only. Prices are indicative catalog prices, not pharmacy shelf prices.",
        disclaimer: DISCLAIMER,
      });
    }
    case "search_companies": {
      const { total, rows } = await searchCompanies(args.query, args.limit ?? 8);
      return ok({ query: args.query, total, count: rows.length, companies: rows });
    }
    case "get_company": {
      const company = await findCompanyProfile({ slug: args.slug });
      if (!company) return fail(`No company found in the MedS Hub directory for "${args.slug}".`);
      return ok({ found: true, company: mapCompany(company) });
    }
    default:
      return fail(`Unknown tool: ${name}`);
  }
}
