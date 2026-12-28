// Registers this website's read-only operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module"; only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every action here reads the catalogue and changes nothing on the page, so none of them
// opens a dialog and none of them can be undone because none of them does anything.
import { App } from "./app.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.searchAction());
    actions.register(SiteActions.recordAction());
    actions.register(SiteActions.alternativesAction());
    actions.register(SiteActions.statusAction());
  }

  static async ready() {
    await App.page.load();
    App.page.prepare();
  }

  static searchAction() {
    return {
      name: "search_medicines",
      description:
        "Search the MedS Hub catalogue of Egyptian medicines by brand name in English or Arabic, by active ingredient, or by manufacturer. Returns up to 20 records with catalogue id, names, recorded active ingredient, manufacturer, strength, the indicative price in EGP, the record's product type, and a provenance block naming the catalogue version, its data date and signature. Call it for any question about a medicine, a price or what a company makes. It reads the catalogue; it does not change the page and it does not reserve or order anything.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            minLength: 2,
            maxLength: 120,
            description: "A brand name, an Arabic name, an active ingredient, or a manufacturer, as the visitor said it.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 20,
            default: 8,
            description: "How many records to return. Use 5 to 8 unless the visitor asks for more.",
          },
        },
      },
      async execute(args) {
        await SiteActions.ready();
        return App.page.search(args.query, args.limit);
      },
    };
  }

  static recordAction() {
    return {
      name: "get_medicine",
      description:
        "Read one catalogue record by its canonical_id from website_search_medicines. Returns every field the catalogue holds for it plus the provenance block. Call it before stating a price for a specific product, or when the visitor asks what a record means.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["canonical_id"],
        properties: {
          canonical_id: {
            type: "integer",
            minimum: 1,
            description: "The canonical_id of a record returned by website_search_medicines.",
          },
        },
      },
      async execute(args) {
        await SiteActions.ready();
        return App.page.get(args.canonical_id);
      },
    };
  }

  static alternativesAction() {
    return {
      name: "find_alternatives",
      description:
        "Find other catalogue records that carry the same recorded active ingredient as a given record, cheapest first, with the price difference from it. Call it when the visitor asks for something cheaper or equivalent. It refuses when the record has no active ingredient recorded, because no equivalent can be matched honestly. Strength, form and pack size are not compared.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["canonical_id"],
        properties: {
          canonical_id: {
            type: "integer",
            minimum: 1,
            description: "The canonical_id of the record to compare against.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 15,
            default: 6,
            description: "How many alternatives to return.",
          },
        },
      },
      async execute(args) {
        await SiteActions.ready();
        return App.page.alternatives(args.canonical_id, args.limit);
      },
    };
  }

  static statusAction() {
    return {
      name: "get_catalog_status",
      description:
        "Read what this catalogue is: its version, the date its prices were taken, how many records it holds, how many are backed by a verified dataset, and the list of things it does not record, such as pack size and an official Authority price. Call it when the visitor asks how current or how reliable a price is, or when you need to say what the catalogue cannot tell them.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      async execute() {
        await SiteActions.ready();
        return App.page.status();
      },
    };
  }
}

export const registerActions = SiteActions.registerActions;
