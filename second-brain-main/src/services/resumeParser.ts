export interface CandidateProfile {
  name?: string;
  currentRole?: string;
  experience?: string;       // e.g. "5 years backend"
  roles: string[];           // job titles held
  skills: string[];          // languages, tools, frameworks
  technologies: string[];    // specific tech stack items
  databases: string[];
  frameworks: string[];
  architecture: string[];    // microservices, REST, event-driven, etc.
  projects: string[];        // short project descriptions
  achievements: string[];
  raw: string;               // trimmed original, kept for fallback
}

let _cached: CandidateProfile | null = null;
let _cachedSource = '';

/** Parse resume text into a compact profile. Result is cached per source string. */
export function parseResume(raw: string): CandidateProfile {
  const text = raw.trim();
  if (!text) return emptyProfile();
  if (text === _cachedSource && _cached) return _cached;

  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  const profile: CandidateProfile = {
    roles: [],
    skills: [],
    technologies: [],
    databases: [],
    frameworks: [],
    architecture: [],
    projects: [],
    achievements: [],
    raw: text.slice(0, 1200), // hard cap on raw fallback
  };

  // Heuristic section detection
  const SECTION_RE = /^(experience|skills?|technologies|tech stack|projects?|achievements?|summary|profile|education|databases?|frameworks?|architecture|responsibilities|tools)/i;
  const ROLE_RE = /\b(engineer|developer|architect|lead|manager|analyst|consultant|intern|senior|junior|full.?stack|backend|frontend|devops|sre|data)\b/i;
  const DB_RE = /\b(postgres|postgresql|mysql|mongodb|redis|oracle|mssql|sql server|cassandra|dynamodb|elasticsearch|sqlite)\b/gi;
  const FRAMEWORK_RE = /\b(spring boot|spring|react|angular|vue|django|flask|express|nestjs|next\.?js|hibernate|jpa|kafka|rabbitmq|grpc|graphql)\b/gi;
  const ARCH_RE = /\b(microservices?|monolith|rest(ful)?|event.driven|cqrs|ddd|domain.driven|serverless|ci\/cd|docker|kubernetes|k8s|aws|azure|gcp|cloud)\b/gi;

  let currentSection = '';

  for (const line of lines) {
    if (SECTION_RE.test(line)) {
      currentSection = line.toLowerCase();
      continue;
    }

    // Name: first non-section line that looks like a name (short, no special chars)
    if (!profile.name && /^[A-Z][a-z]+ [A-Z][a-z]+/.test(line) && line.length < 50) {
      profile.name = line;
      continue;
    }

    // Current/previous roles
    if (ROLE_RE.test(line) && line.length < 120) {
      if (!profile.currentRole) profile.currentRole = line;
      else if (profile.roles.length < 5) profile.roles.push(line);
    }

    // Databases
    const dbs = line.match(DB_RE);
    if (dbs) dbs.forEach(d => addUnique(profile.databases, d.toLowerCase()));

    // Frameworks
    const fws = line.match(FRAMEWORK_RE);
    if (fws) fws.forEach(f => addUnique(profile.frameworks, f));

    // Architecture patterns
    const archs = line.match(ARCH_RE);
    if (archs) archs.forEach(a => addUnique(profile.architecture, a));

    // Skills / technologies section
    if (/skills?|technologies|tech stack|tools/i.test(currentSection)) {
      const items = line.split(/[,;|•·]/).map(s => s.trim()).filter(s => s.length > 1 && s.length < 40);
      items.forEach(item => addUnique(profile.skills, item));
    }

    // Projects section
    if (/projects?/i.test(currentSection) && line.length > 20 && profile.projects.length < 6) {
      profile.projects.push(line.slice(0, 120));
    }

    // Achievements
    if (/achievements?|accomplishments?/i.test(currentSection) && line.length > 15 && profile.achievements.length < 5) {
      profile.achievements.push(line.slice(0, 100));
    }

    // Experience summary
    if (/experience|summary|profile/i.test(currentSection) && !profile.experience && line.length > 20) {
      profile.experience = line.slice(0, 200);
    }
  }

  // Deduplicate technologies from skills + frameworks + databases
  profile.technologies = [...new Set([...profile.frameworks, ...profile.databases, ...profile.skills.slice(0, 20)])];

  _cachedSource = text;
  _cached = profile;
  return profile;
}

/** Build a compact context string relevant to the current question keywords. */
export function buildRelevantContext(profile: CandidateProfile, question: string): string {
  if (!profile.raw) return '';

  const q = question.toLowerCase();
  const parts: string[] = [];

  if (profile.name) parts.push(`Candidate: ${profile.name}`);
  if (profile.currentRole) parts.push(`Current role: ${profile.currentRole}`);
  if (profile.experience) parts.push(`Background: ${profile.experience}`);

  // Include roles if question is about experience/background
  if (/experience|background|yourself|role|work|career/i.test(q) && profile.roles.length) {
    parts.push(`Previous roles: ${profile.roles.slice(0, 3).join(', ')}`);
  }

  // Include relevant tech
  const relevantTech = profile.technologies.filter(t => q.includes(t.toLowerCase()));
  const techToShow = relevantTech.length ? relevantTech : profile.technologies.slice(0, 12);
  if (techToShow.length) parts.push(`Tech: ${techToShow.join(', ')}`);

  // Databases if relevant
  if (profile.databases.length && (/database|db|sql|nosql|storage|persist/i.test(q) || relevantTech.some(t => profile.databases.includes(t)))) {
    parts.push(`Databases: ${profile.databases.join(', ')}`);
  }

  // Frameworks if relevant
  if (profile.frameworks.length && (/framework|spring|react|api|service|backend|frontend/i.test(q) || relevantTech.length)) {
    parts.push(`Frameworks: ${profile.frameworks.slice(0, 8).join(', ')}`);
  }

  // Architecture if relevant
  if (profile.architecture.length && /architect|design|microservice|system|scale|pattern|cloud|deploy/i.test(q)) {
    parts.push(`Architecture: ${profile.architecture.slice(0, 6).join(', ')}`);
  }

  // Projects if relevant
  if (profile.projects.length && /project|built|implement|develop|work on/i.test(q)) {
    parts.push(`Projects: ${profile.projects.slice(0, 3).join(' | ')}`);
  }

  // Achievements if relevant
  if (profile.achievements.length && /achiev|accomplish|impact|result|improve/i.test(q)) {
    parts.push(`Achievements: ${profile.achievements.slice(0, 2).join(' | ')}`);
  }

  return parts.join('\n').slice(0, 600);
}

function addUnique(arr: string[], val: string) {
  const v = val.trim();
  if (v && !arr.some(x => x.toLowerCase() === v.toLowerCase())) arr.push(v);
}

function emptyProfile(): CandidateProfile {
  return { roles: [], skills: [], technologies: [], databases: [], frameworks: [], architecture: [], projects: [], achievements: [], raw: '' };
}
