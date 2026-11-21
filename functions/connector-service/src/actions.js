import {
  BUYER_TYPES,
  ConnectorError,
  INQUIRY_STATUSES,
  PRODUCT_CLASSES,
  PROVIDER_ROLES,
  SORTS,
  asNumber,
  clip,
  isConnectorAdmin,
  isListedMember,
  memberIdList,
  publicLot,
  publicProvider,
  requireAdmin,
  requireUser,
} from "./access.js";

async function isProviderOperator(store, account, provider, env = {}) {
  if (!account?.$id || !provider) return false;
  if (isConnectorAdmin(account, env)) return true;
  if (isListedMember(account, provider)) return true;
  if (provider.team_id) {
    const members = await store.listTeamMemberIds(provider.team_id);
    if (members.includes(account.$id)) return true;
  }
  return false;
}

async function requireProviderOperator(store, account, provider, env = {}) {
  requireUser(account);
  if (await isProviderOperator(store, account, provider, env)) return account;
  throw new ConnectorError(403, "Only this provider's team or a platform administrator can change stock lots.");
}

function requireRole(value) {
  const role = clip(value, 32);
  if (!PROVIDER_ROLES.has(role)) {
    throw new ConnectorError(400, "Role must be pharmacy, retailer, warehouse, distributor, or manufacturer.");
  }
  return role;
}

function requireClass(value) {
  const productClass = clip(value, 32);
  if (!PRODUCT_CLASSES.has(productClass)) {
    throw new ConnectorError(400, "Product class must be medicine_rx, medicine_non_rx, or fmcg.");
  }
  return productClass;
}

function parseItems(raw) {
  let items = raw;
  if (typeof raw === "string") {
    try {
      items = JSON.parse(raw);
    } catch {
      throw new ConnectorError(400, "Items must be a JSON list.");
    }
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new ConnectorError(400, "Add at least one item to the inquiry.");
  }
  const cleaned = items.slice(0, 20).map((item) => ({
    medicine_id: clip(item?.medicine_id, 64),
    sku_label: clip(item?.sku_label || item?.name, 200),
    quantity: asNumber(item?.quantity) ?? 1,
  }));
  if (cleaned.every((item) => !item.medicine_id && !item.sku_label)) {
    throw new ConnectorError(400, "Each inquiry item needs a product id or name.");
  }
  return cleaned;
}

function sortRows(rows, sort, originLat, originLng) {
  const key = SORTS.has(sort) ? sort : "nearest";
  const copy = rows.slice();
  copy.sort((a, b) => {
    if (key === "discount") {
      const da = asNumber(a.lot.discount_percent) ?? -1;
      const db = asNumber(b.lot.discount_percent) ?? -1;
      return db - da;
    }
    if (key === "expiry") {
      const ea = a.lot.expiry ? Date.parse(a.lot.expiry) : Number.POSITIVE_INFINITY;
      const eb = b.lot.expiry ? Date.parse(b.lot.expiry) : Number.POSITIVE_INFINITY;
      return ea - eb;
    }
    const da = a.provider.distance_km;
    const db = b.provider.distance_km;
    if (da == null && db == null) {
      const ua = a.lot.updated_at || "";
      const ub = b.lot.updated_at || "";
      return ub.localeCompare(ua);
    }
    if (da == null) return 1;
    if (db == null) return -1;
    return da - db;
  });
  void originLat;
  void originLng;
  return copy;
}

export async function handleAction(store, action, body, account, env = {}) {
  const name = String(action || "").trim();
  if (!name) throw new ConnectorError(400, "Missing action.");

  if (name === "list_availability") {
    const medicineId = clip(body.medicine_id, 64);
    const originLat = asNumber(body.origin_lat);
    const originLng = asNumber(body.origin_lng);
    const sort = clip(body.sort, 16) || "nearest";
    const lots = medicineId
      ? await store.listActiveLotsByMedicine(medicineId, 200)
      : await store.listActiveLots(200);
    const providers = await store.listActiveProviders(200);
    const byId = new Map(providers.map((row) => [row.$id, row]));
    const rows = [];
    for (const lot of lots) {
      const provider = byId.get(lot.provider_id);
      if (!provider || !provider.active || !lot.active) continue;
      rows.push({
        provider: publicProvider(provider, originLat, originLng),
        lot: publicLot(lot),
      });
    }
    return { ok: true, rows: sortRows(rows, sort, originLat, originLng), empty: rows.length === 0 };
  }

  if (name === "create_inquiry") {
    const user = requireUser(account);
    const provider = await store.getProvider(clip(body.provider_id, 36));
    if (!provider || !provider.active) {
      throw new ConnectorError(404, "That provider is not onboarded or is not active.");
    }
    const buyerType = clip(body.buyer_type, 8) || "b2c";
    if (!BUYER_TYPES.has(buyerType)) {
      throw new ConnectorError(400, "Buyer type must be b2c or b2b.");
    }
    const items = parseItems(body.items || body.items_json);
    const inquiry = await store.createInquiry({
      requester_id: user.$id,
      provider_id: provider.$id,
      buyer_type: buyerType,
      items_json: JSON.stringify(items),
      filters_json: clip(typeof body.filters_json === "string" ? body.filters_json : JSON.stringify(body.filters || {}), 2000),
      message: clip(body.message, 2000),
      status: "sent",
      medicine_id: clip(body.medicine_id, 64),
    });
    return { ok: true, inquiry: { $id: inquiry.$id, status: inquiry.status, provider_id: inquiry.provider_id } };
  }

  if (name === "list_my_inquiries") {
    const user = requireUser(account);
    const rows = await store.listInquiriesByRequester(user.$id, 100);
    return { ok: true, inquiries: rows };
  }

  if (name === "list_provider_inquiries") {
    const user = requireUser(account);
    const provider = await store.getProvider(clip(body.provider_id, 36));
    if (!provider) throw new ConnectorError(404, "Provider not found.");
    await requireProviderOperator(store, user, provider, env);
    return { ok: true, inquiries: await store.listInquiriesByProvider(provider.$id, 100) };
  }

  if (name === "update_inquiry_status") {
    const user = requireUser(account);
    const inquiry = await store.getInquiry(clip(body.inquiry_id, 36));
    if (!inquiry) throw new ConnectorError(404, "Inquiry not found.");
    const status = clip(body.status, 16);
    if (!INQUIRY_STATUSES.has(status) || status === "sent") {
      throw new ConnectorError(400, "Status must be seen or closed.");
    }
    const provider = await store.getProvider(inquiry.provider_id);
    if (!provider) throw new ConnectorError(404, "Provider not found.");
    const isRequester = inquiry.requester_id === user.$id;
    const isOperator = await isProviderOperator(store, user, provider, env);
    if (isRequester && status === "closed") {
      const saved = await store.updateInquiry(inquiry.$id, { status: "closed" });
      return { ok: true, inquiry: saved };
    }
    if (!isOperator) {
      throw new ConnectorError(403, "Only the requester, the provider team, or an administrator can update this inquiry.");
    }
    const saved = await store.updateInquiry(inquiry.$id, { status });
    return { ok: true, inquiry: saved };
  }

  if (name === "admin_list_providers") {
    requireAdmin(account, env);
    return { ok: true, providers: await store.listProviders(200) };
  }

  if (name === "admin_upsert_provider") {
    const admin = requireAdmin(account, env);
    const displayName = clip(body.display_name, 200);
    const licenceNumber = clip(body.licence_number, 80);
    const city = clip(body.city, 120);
    if (!displayName || !licenceNumber || !city) {
      throw new ConnectorError(400, "Name, licence number, and city are required.");
    }
    const payload = {
      display_name: displayName,
      role: requireRole(body.role),
      licence_number: licenceNumber,
      licence_declared: body.licence_declared !== false,
      city,
      area: clip(body.area, 120),
      lat: asNumber(body.lat),
      lng: asNumber(body.lng),
      contact_phone: clip(body.contact_phone, 32),
      contact_whatsapp: clip(body.contact_whatsapp, 32),
      team_id: clip(body.team_id, 36),
      company_id: clip(body.company_id, 36),
      member_ids: memberIdList({ member_ids: body.member_ids }).slice(0, 40),
      active: body.active !== false,
    };
    const existingId = clip(body.provider_id, 36);
    if (existingId) {
      const current = await store.getProvider(existingId);
      if (!current) throw new ConnectorError(404, "Provider not found.");
      const saved = await store.updateProvider(existingId, payload);
      return { ok: true, provider: saved };
    }
    const saved = await store.createProvider({
      ...payload,
      onboarded_by: admin.$id,
      onboarded_at: new Date().toISOString(),
    });
    return { ok: true, provider: saved };
  }

  if (name === "list_my_providers") {
    const user = requireUser(account);
    const all = isConnectorAdmin(user, env)
      ? await store.listProviders(200)
      : await store.listActiveProviders(200);
    const mine = [];
    for (const provider of all) {
      if (await isProviderOperator(store, user, provider, env)) mine.push(provider);
    }
    return { ok: true, providers: mine, is_admin: isConnectorAdmin(user, env) };
  }

  if (name === "list_provider_stock") {
    const user = requireUser(account);
    const provider = await store.getProvider(clip(body.provider_id, 36));
    if (!provider) throw new ConnectorError(404, "Provider not found.");
    await requireProviderOperator(store, user, provider, env);
    return { ok: true, lots: await store.listLotsByProvider(provider.$id, 200) };
  }

  if (name === "upsert_stock_lot") {
    const user = requireUser(account);
    const provider = await store.getProvider(clip(body.provider_id, 36));
    if (!provider) throw new ConnectorError(404, "Provider not found.");
    await requireProviderOperator(store, user, provider, env);
    const sku = clip(body.sku_label, 200);
    const quantity = asNumber(body.quantity);
    if (!sku || quantity == null || quantity < 0) {
      throw new ConnectorError(400, "A stock lot needs a label and a non-negative quantity.");
    }
    const discount = asNumber(body.discount_percent);
    if (discount != null && (discount < 0 || discount > 100)) {
      throw new ConnectorError(400, "Discount percent must be between 0 and 100.");
    }
    const payload = {
      provider_id: provider.$id,
      medicine_id: clip(body.medicine_id, 64),
      sku_label: sku,
      quantity,
      expiry: clip(body.expiry, 40) || null,
      price: asNumber(body.price),
      discount_percent: discount,
      product_class: requireClass(body.product_class),
      updated_at: new Date().toISOString(),
      updated_by: user.$id,
      active: body.active !== false,
    };
    const existingId = clip(body.lot_id, 36);
    if (existingId) {
      const current = await store.getLot(existingId);
      if (!current || current.provider_id !== provider.$id) {
        throw new ConnectorError(404, "Stock lot not found for this provider.");
      }
      return { ok: true, lot: await store.updateLot(existingId, payload) };
    }
    return { ok: true, lot: await store.createLot(payload) };
  }

  if (name === "deactivate_stock_lot") {
    const user = requireUser(account);
    const lot = await store.getLot(clip(body.lot_id, 36));
    if (!lot) throw new ConnectorError(404, "Stock lot not found.");
    const provider = await store.getProvider(lot.provider_id);
    if (!provider) throw new ConnectorError(404, "Provider not found.");
    await requireProviderOperator(store, user, provider, env);
    const saved = await store.updateLot(lot.$id, {
      active: false,
      updated_at: new Date().toISOString(),
      updated_by: user.$id,
    });
    return { ok: true, lot: saved };
  }

  throw new ConnectorError(400, "Unknown action.");
}
