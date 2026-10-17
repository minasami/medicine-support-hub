# DNS: consolidate medicinesupport.app onto name.com nameservers (instructions only, NOT executed)
Prepared 2026-10-07 ~17:00 Cairo. No DNS change has been made. This is a separate, earlier change than the AWS cut-over:
after it, the site still points at Appwrite exactly as today.

## What the public resolvers see today (dns.google, read-only)
| Name | Record(s) |
|---|---|
| `medicinesupport.app` | **CNAME** `appwrite.network.` (TTL 300) → Fastly 151.101.{3,67,131,195}.52 / 2a04:4e42:{0,200,400,600}::820 |
| `medicinesupport.app` TXT | `google-site-verification=Q5G75Dl_jrXj0tv408j8JjNT4nVWlQeZBloksCnshSA`, `gridinsoft-verify=ir4sbh7f1k1x1aqi8deqqxsuxyijg9ps8f8vf0696u4gphnt0qza2cvtmnh6nx1b` |
| `medicinesupport.app` MX / CAA | none of its own (the apex CNAME answers for them, so there is effectively no mail and no CAA) |
| `appwrite.medicinesupport.app` | CNAME `fra.cloud.appwrite.io.` (→ `fastly.appwrite.systems`) — **Appwrite API custom domain; must keep working** |
| `www.medicinesupport.app` | no record |
| SOA | `ns1.name.com. hostmaster.nsone.net.` (so the answer above came from the name.com zone) |
| Delegation (NS) | `ns1psw/ns2dfg/ns3dgj/ns4sxy.name.com` **plus** `ns1/ns2.appwrite.zone` (mixed) |

Problems: (1) mixed NS, so resolvers that land on appwrite.zone may get different answers; (2) a CNAME at the zone apex is
invalid DNS (it can't coexist with SOA/NS/TXT); some resolvers/validators misbehave.
The box can't query the nameservers directly (port 53 blocked), so step 1 below has you do that comparison yourself.

## Step-by-step (name.com is the registrar)
0. **Prep (day −2):** pick a quiet window. Nothing here touches AWS; Appwrite stays the host.
1. **Compare the two zones** from your computer:
   ```
   for ns in ns1psw.name.com ns1.appwrite.zone; do echo "== $ns"; for n in medicinesupport.app www.medicinesupport.app appwrite.medicinesupport.app; do for t in A AAAA CNAME TXT MX CAA; do dig +short @$ns $n $t | sed "s/^/$n $t /"; done; done; done
   ```
   Also open Appwrite Console → Organization → Domains → `medicinesupport.app` and list every record there. Note anything
   that exists only in the appwrite.zone (for example extra TXT verification records, or records for other subdomains).
2. **Build the complete zone in name.com** (name.com → My Domains → medicinesupport.app → Manage DNS records). It must contain:
   | Host | Type | Answer | TTL |
   |---|---|---|---|
   | (apex, blank) | **ANAME** | `appwrite.network` | 300 |
   | `appwrite` | CNAME | `fra.cloud.appwrite.io` | 300 |
   | (apex) | TXT | `google-site-verification=Q5G75Dl_jrXj0tv408j8JjNT4nVWlQeZBloksCnshSA` | 300 |
   | (apex) | TXT | `gridinsoft-verify=ir4sbh7f1k1x1aqi8deqqxsuxyijg9ps8f8vf0696u4gphnt0qza2cvtmnh6nx1b` | 300 |
   | …plus anything else found only in the appwrite.zone in step 1 | | | |
   Replace the apex **CNAME** with an **ANAME** to the same target (name.com's ANAME flattens to A/AAAA, so the same Fastly IPs come back and TXT records stay valid).
   Leave `www` empty for now (it gets added at AWS cut-over), or add `www` CNAME `appwrite.network` if you also want www on Appwrite today
   (in that case also add www as a domain in the Appwrite Site, otherwise it shows an Appwrite 404).
   Do not touch `appwrite`, apart from making sure it exists exactly as above.
3. **Check the name.com zone before the switch:** `dig +short @ns1psw.name.com medicinesupport.app A` should give the Fastly IPs (via the ANAME),
   and `dig +short @ns1psw.name.com appwrite.medicinesupport.app CNAME` should give `fra.cloud.appwrite.io.`. Load https://medicinesupport.app and
   test a login (that goes through appwrite.medicinesupport.app).
4. **Change the delegation:** name.com → medicinesupport.app → Nameservers → keep only
   `ns1psw.name.com, ns2dfg.name.com, ns3dgj.name.com, ns4sxy.name.com` and remove `ns1.appwrite.zone, ns2.appwrite.zone`.
   (If name.com shows "Use default nameservers", choosing it gives the same four.)
5. **Leave the Appwrite-side DNS zone in place for 48 h** (don't delete it in the Appwrite console yet), so resolvers that cached the old NS still get answers.
6. **Verify over 24–48 h:** `dig NS medicinesupport.app @8.8.8.8` and `@1.1.1.1` show only name.com; `curl -sI https://medicinesupport.app` returns 200 from Appwrite;
   `curl -s https://appwrite.medicinesupport.app/v1/health/version` answers; Google Search Console verification stays green; the Appwrite Console still shows the custom domains as verified.
7. **Afterwards:** remove the domain's DNS zone from Appwrite's Domains page only (do NOT remove the Site custom domain or the `appwrite.` API domain).
8. **Rollback:** put the two `appwrite.zone` nameservers back at name.com. Nothing else changed.

## Later (the AWS cut-over, CUTOVER-PLAN.md D-E; needs a separate go-ahead)
Change only the apex ANAME target (and add `www`) to the Amplify/CloudFront target after the Amplify domain + ACM validation CNAME are set up. `appwrite.medicinesupport.app` stays on Appwrite until Auth/Rx move.
