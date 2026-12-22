import { type ComponentType, type SVGProps, useState } from "react";
import { ExternalLink, Mail, MessageCircle, UserRound, X } from "lucide-react";

const FOUNDER_WHATSAPP = "https://wa.me/201284590503";
const FOUNDER_EMAIL = "minasamitawfiksaad@gmail.com";
const FOUNDER_LINKEDIN = "https://www.linkedin.com/in/jesussavedmina/";

/**
 * The structured request form was removed because its Appwrite collection no longer exists
 * and there is no monitored AWS lead inbox. Keep the direct contact routes visible instead.
 */
export function FloatingFounderContact() {
  const [open, setOpen] = useState(false);

  return (
    <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-[60] flex flex-col items-end gap-3">
      {open && (
        <div
          role="dialog"
          aria-label="Talk to the Founder"
          className="w-[calc(100vw-2.5rem)] max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/20"
        >
          <div className="bg-[#0B1F33] p-5 text-white">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-sky-300">
                  <UserRound className="h-4 w-4" />
                  Talk to the Founder
                </div>
                <div className="mt-2 text-lg font-bold">
                  Mina Samy Tawfik Saad
                </div>
                <div className="mt-1 text-sm text-slate-300">
                  Partnerships · Product data · Pilots · Collaboration
                </div>
              </div>
              <button
                type="button"
                aria-label="Close contact card"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                onClick={() => setOpen(false)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-3 p-4">
            <div className="space-y-2">
              <ContactLink
                href={FOUNDER_WHATSAPP}
                label="WhatsApp"
                detail="Fastest for partnerships"
                icon={MessageCircle}
              />
              <ContactLink
                href={`mailto:${FOUNDER_EMAIL}`}
                label="Email"
                detail={FOUNDER_EMAIL}
                icon={Mail}
              />
              <ContactLink
                href={FOUNDER_LINKEDIN}
                label="LinkedIn"
                detail="Professional profile"
                icon={LinkedinIcon}
              />
            </div>
            <p className="text-xs text-slate-500">
              Choose a contact route above. Your message opens in your own app;
              nothing is sent from this page.
            </p>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2 rounded-full bg-[#0B1F33] px-4 py-3 font-semibold text-white shadow-xl shadow-slate-900/25 transition hover:-translate-y-0.5 hover:bg-slate-800"
        aria-expanded={open}
        aria-label="Talk to the Founder — contact Mina Samy Tawfik Saad"
      >
        <MessageCircle className="h-5 w-5 text-[#10B981]" />
        <span className="hidden sm:inline">Talk to the Founder</span>
      </button>
    </div>
  );
}

/** Previous lucide LinkedIn glyph. Brand icons were removed in lucide-react 1. */
function LinkedinIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
      <rect width="4" height="12" x="2" y="9" />
      <circle cx="4" cy="4" r="2" />
    </svg>
  );
}

function ContactLink({
  href,
  label,
  detail,
  icon: Icon,
}: {
  href: string;
  label: string;
  detail: string;
  icon: ComponentType<{ className?: string }>;
}) {
  const external = href.startsWith("http");
  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="flex items-center justify-between rounded-xl border border-slate-200 p-3 transition hover:border-sky-300 hover:bg-sky-50"
    >
      <span className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-50">
          <Icon className="h-4 w-4 text-[#0EA5E9]" />
        </span>
        <span>
          <span className="block text-sm font-semibold text-[#0B1F33]">
            {label}
          </span>
          <span className="block text-xs text-slate-500">{detail}</span>
        </span>
      </span>
      <ExternalLink className="h-4 w-4 text-slate-400" />
    </a>
  );
}
