/** PharmaLink presents declared facts; these helpers never rank people. */
export type CareerProfile = {
  full_name: string;
  headline: string | null;
  summary: string | null;
  professional_type: string;
  city: string | null;
  country: string | null;
  skills: string[];
};

export function profileChecklist(profile: CareerProfile | null) {
  const present = (value: string | null | undefined) => Boolean(value?.trim());
  return [
    {
      key: "identity",
      done: present(profile?.full_name) && present(profile?.professional_type),
    },
    { key: "headline", done: present(profile?.headline) },
    { key: "summary", done: present(profile?.summary) },
    {
      key: "location",
      done: present(profile?.city) && present(profile?.country),
    },
    { key: "skills", done: Boolean(profile?.skills?.some(present)) },
  ];
}

function normalized(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function skillOverlap(profileSkills: string[], jobSkills: string[]) {
  const owned = new Set(profileSkills.map(normalized).filter(Boolean));
  const seen = new Set<string>();
  const shared: string[] = [];
  const notListed: string[] = [];
  for (const skill of jobSkills) {
    const key = normalized(skill);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    (owned.has(key) ? shared : notListed).push(skill.trim());
  }
  return { shared, notListed };
}

// Keep professional operations out of the legacy interceptor's [] default.
// Replace this guard only when an authenticated Appwrite implementation exists.
export function isProfessionalOperation(path: string) {
  const pathname = path.split("?")[0];
  return (
    /^\/rest\/v1\/(professional_(profiles|employment_records|job_posts|job_applications|endorsements)|employment_verification_requests)\/?$/.test(
      pathname,
    ) ||
    /^\/rest\/v1\/rpc\/(review_employment_verification|review_professional_job_application)\/?$/.test(
      pathname,
    )
  );
}
