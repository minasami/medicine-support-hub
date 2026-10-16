import { withActor, requireModuleRole, HttpError } from '../aws-core/lambda/auth.mjs';
const roles = {
  accounts: { read: ['crm_manager','crm_sales','crm_finance','crm_rep'], create: ['crm_manager','crm_sales'] },
  products: { read: ['crm_manager','crm_sales','crm_finance','crm_inventory','crm_rep'], create: ['crm_manager','crm_inventory'] },
};
const uuid = value => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new HttpError(400,'Invalid company_id');
  return value;
};
const text = (value, max, required = false) => {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new HttpError(400,'Invalid text field');
  return value.trim();
};
function body(event, allowed) {
  if (event.isBase64Encoded || typeof event.body !== 'string' || event.body.length > 8192) throw new HttpError(400,'Invalid request body');
  let data; try { data = JSON.parse(event.body); } catch { throw new HttpError(400,'Invalid JSON'); }
  if (!data || Array.isArray(data) || typeof data !== 'object' || Object.keys(data).some(k => !allowed.includes(k))) throw new HttpError(400,'Unexpected fields');
  return data;
}
const reply = (statusCode, value) => ({statusCode, headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(value)});
export const makeHandler = ({pool, enabled = process.env.CRM_AWS_ENABLED === 'true'}) => async event => {
  if (!enabled) return reply(503,{error:'CRM AWS is disabled'});
  try {
    return await withActor(pool,event,async db => {
      const route = event.routeKey;
      if (route === 'GET /crm/accounts' || route === 'GET /crm/products') {
        const resource = route === 'GET /crm/accounts' ? 'accounts' : 'products';
        const company = uuid(event.queryStringParameters?.company_id);
        await requireModuleRole(db,company,'crm',roles[resource].read);
        const query = resource === 'accounts'
          ? 'SELECT id,company_id,name,account_type,area,email,phone,created_at FROM crm.accounts WHERE company_id=$1 ORDER BY created_at,id LIMIT 100'
          : 'SELECT id,company_id,name,disease_area,currency,price_minor,stock_quantity,created_at FROM crm.products WHERE company_id=$1 ORDER BY created_at,id LIMIT 100';
        return reply(200,{data:(await db.query(query,[company])).rows});
      }
      if (route === 'POST /crm/accounts') {
        const b=body(event,['company_id','name','account_type','area','email','phone']);
        const company=uuid(b.company_id);
        await requireModuleRole(db,company,'crm',roles.accounts.create);
        if (!['doctor','pharmacy','hospital','distributor'].includes(b.account_type)) throw new HttpError(400,'Invalid account_type');
        const values=[company,text(b.name,200,true),b.account_type,text(b.area,200),text(b.email,320),text(b.phone,50)];
        const result=await db.query('INSERT INTO crm.accounts(company_id,name,account_type,area,email,phone) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,company_id,name,account_type,area,email,phone,created_at',values);
        return reply(201,{data:result.rows[0]});
      }
      if (route === 'POST /crm/products') {
        const b=body(event,['company_id','name','disease_area','currency','price_minor']);
        const company=uuid(b.company_id);
        await requireModuleRole(db,company,'crm',roles.products.create);
        if (!['EGP','USD','EUR','SAR','AED'].includes(b.currency) || !Number.isInteger(b.price_minor) || b.price_minor<0 || b.price_minor>1000000000) throw new HttpError(400,'Invalid price or currency');
        const result=await db.query('INSERT INTO crm.products(company_id,name,disease_area,currency,price_minor) VALUES($1,$2,$3,$4,$5) RETURNING id,company_id,name,disease_area,currency,price_minor,stock_quantity,created_at',[company,text(b.name,200,true),text(b.disease_area,200),b.currency,b.price_minor]);
        return reply(201,{data:result.rows[0]});
      }
      throw new HttpError(404,'Route not found');
    });
  } catch (e) {
    const status=e instanceof HttpError ? e.status : e.code==='42501' ? 403 : e.code==='23505' ? 409 : ['23514','23502','22P02','22001'].includes(e.code) ? 400 : 500;
    return reply(status,{error:e instanceof HttpError ? e.message : ({403:'Access denied',409:'Conflict',400:'Invalid input'}[status] || 'CRM request failed')});
  }
};
