// Types shared by the server and the web UI (plain TS, no imports: both apps load it by relative path)

export type SourceId = 'jooble' | 'linkedin' | 'freehire' | 'adzuna' | 'cliclavoro' | 'manual';
export type MatchStatus = 'pending' | 'filtered' | 'scored' | 'error';
/** Where the user put a posting: «Da vedere», saved, applied, hidden («Non mi interessa»), expired (no longer open) */
export type UserState = 'new' | 'saved' | 'applied' | 'hidden' | 'expired';

/** Where an application stands: sent and waiting, an answer came, interview, job offered, no */
export type AppStage = 'sent' | 'reply' | 'interview' | 'offer' | 'no';

/** The follow-up of an application (a match the user marked as applied) */
export interface Application {
  /** When it was sent (ISO time; the user can correct the day) */
  at: string;
  stage: AppStage;
  notes: string;
  /** When the follow-up reminder went to Telegram, if it did */
  remindedAt: string | null;
  /** No follow-up nudge before then (ISO time): «Ho sollecitato», «Ricordamelo tra 4 giorni» or «Aspetto risposta», here or on Telegram */
  remindAfter: string | null;
  /** When and how the interview is (#377), once written; kept when the application moves on */
  interview: Interview | null;
}

/** How an interview is held: somewhere, on a video call, on the phone */
export type InterviewMode = 'place' | 'online' | 'phone';

/** The next interview of an application: the last one, once it is over */
export interface Interview {
  /** When it starts (ISO time) */
  at: string;
  /** The time zone its day and time are told in: Job Radar's, which a browser may not be in */
  zone: string;
  mode: InterviewMode;
  /** In person: its address when it isn't the workplace. Online: the call's link. '' when not said */
  where: string;
  /** Over, and waiting for an answer («Aspetto risposta») */
  waiting: boolean;
}

export interface Track {
  id: string;
  label: string;
  /** 1 = preferred; higher numbers are fallbacks */
  priority: number;
  queries: string[];
}

export interface Profile {
  id: string;
  name: string;
  location: {
    label: string;
    /** Place name sent to the job sources */
    searchWhere: string;
    radiusKm: number;
    /** A job's location must mention one of these (unless it is remote) */
    allowedPlaces: string[];
    /** Places (towns or districts) that are never OK, also looked for in the description */
    blockedPlaces?: string[];
    /** Locations too vague to judge (e.g. "Umbria"): left to the LLM. Default: umbria, italia, italy */
    vaguePlaces?: string[];
    allowRemote: boolean;
    /** Where remote jobs are searched (default Italy) */
    remoteArea?: RemoteArea;
  };
  tracks: Track[];
  hours: string[];
  shiftsOk: boolean;
  /**
   * Words or phrases that reject a job; a trailing * matches any ending ("provvigion*"). `languages`: postings
   * written in one of these are left out before the AI (#260); missing or empty: none
   */
  exclude: {
    keywords: string[];
    languages?: PostingLanguage[];
    /** #287: the title must contain one of these words (same syntax as keywords); none ticked: no rule */
    titleMustHave?: string[];
    /** #287: the title must not contain any of these words (title only) */
    titleWords?: string[];
  };
  languages: string;
  notes: string;
  /** Year of birth (optional, stays local): apprenticeships are only up to 29 years of age */
  birthYear?: number;
  /** Receives NASpI (unemployment benefit): an apprenticeship is then possible at any age */
  naspi?: boolean;
  /**
   * «Netto minimo» (#266): the take-home pay a month below which a posting isn't worth it. Postings whose written pay
   * leaves less go after the others in «Più adatti prima», with the reason on the card; never hidden
   */
  minNetMonthly?: number;
  /**
   * «Cosa hai» (#265): the licences and certificates the person has and what they are available for. Missing: never
   * said (nothing ticked), so nothing is judged; a list: a posting's must-have that isn't in it shows on the card, and
   * one that takes more than a short course caps the score
   */
  has?: Requirement[];
  /** CV files relative to private/ */
  cvFiles: string[];
  notify: Notify;
  /**
   * Home address, geocoded once by the server (OpenStreetMap). The coordinates stay in the
   * profile file: distances to jobs are computed locally, never sent anywhere.
   */
  home?: {
    /** As typed; the coordinates ("45.46420, 9.19000") when the person gave only those (`pinHome` in geo.ts) */
    address: string;
    lat?: number;
    lon?: number;
    /** The place OpenStreetMap found for the address, shown so a wrong match can be spotted */
    found?: string;
    /** How closely that lookup placed the address (missing: not known, an older lookup) */
    precision?: HomePrecision;
    /**
     * The person placed the point themselves (their phone's position, or coordinates they pasted): kept while the
     * address stays the same, and never looked up again
     */
    pinned?: boolean;
  };
  /** Usual working hours and day, for the bus itineraries ("Come arrivare"); defaults when missing */
  commute?: Commute;
  /** How the candidate gets to work; missing = not asked yet (bus routes shown, no car estimates) */
  travel?: Travel;
  /**
   * «Impara dai tuoi voti»: after this many new ratings the local AI writes again what it learned, and the
   * postings in «Da vedere» and «Salvati» follow it. 0: off (the ratings don't change the scores); missing:
   * RELEARN_EVERY
   */
  relearnEvery?: number;
}

/** A licence, a certificate or an availability a posting may ask for (#265: shared/requirements.ts) */
export type Requirement =
  | 'patente-b' | 'patente-c' | 'patente-ce' | 'patente-d' | 'cqc' | 'adr'
  | 'haccp' | 'muletto' | 'ple' | 'sicurezza' | 'primo-soccorso' | 'antincendio' | 'oss' | 'asa'
  | 'turni' | 'weekend' | 'notte' | 'trasferte';

/** One thing a posting asks for, and whether it is only welcome («gradita», «titolo preferenziale») */
export interface Asked {
  id: Requirement;
  plus: boolean;
}

export type TravelMode = 'car' | 'bus' | 'train' | 'bike';

export type RemoteArea = 'it' | 'eu' | 'americas' | 'world';

export interface Travel {
  modes: TravelMode[];
  /** Only remote jobs: the ones to go to are left out */
  remoteOnly?: boolean;
  /** «Abbonamento del bus o del treno» (#267): euro a month; missing: TRIP_COST.busPass */
  busPass?: number;
  /** «Costo dell'auto» (#267): cents of euro a km of road, fuel and wear; missing: TRIP_COST.carCents */
  carCents?: number;
}

/** "HH:MM" start and end of the working day */
export interface Shift {
  start: string;
  end: string;
}

/** Full-time and part-time hours */
export interface Shifts {
  fullTime: Shift;
  partTime: Shift;
}

/** Monday-Friday timetable: school period or school holidays */
export type WeekdayPeriod = 'weekday-school' | 'weekday-holiday';

/** How closely the lookup placed the home address: the house itself, only its street, or a wider area */
export type HomePrecision = 'house' | 'street' | 'area';

/** Usual working hours: Monday-Friday (the top-level shifts) and Saturday-Sunday */
export interface Commute extends Shifts {
  day: WeekdayPeriod;
  weekend: Shifts;
}

/** Ways to apply written in a posting */
export interface Contacts {
  emails: string[];
  phones: string[];
}

/** One question an interviewer is likely to ask, and a short note on how to answer it from the CV */
export interface InterviewQuestion {
  question: string;
  /** From the CV only: what to say, never invented experience */
  hint: string;
}

/**
 * «Preparati al colloquio» (#268): what the profile's AI wrote for one job, kept with it. The rest of the page (getting
 * there, what to bring, what the contract must give) is worked out when shown, from what is already known
 */
export interface InterviewPrep {
  /** 5-8 questions they will likely ask */
  questions: InterviewQuestion[];
  /** 2-3 questions worth asking them (hours, contract, start date) */
  toAsk: string[];
  /** ISO time it was written */
  updatedAt: string;
}

/** One line of the CV that can be left out of the PDF without deleting it (#264) */
export interface CvPoint {
  text: string;
  hidden?: boolean;
}

export interface CvExperience {
  /** Stable while editing and for «CV per questo annuncio»'s order */
  id: string;
  role: string;
  employer: string;
  place: string;
  /** As the person writes it: «2021», «marzo 2021», «oggi» */
  from: string;
  to: string;
  points: CvPoint[];
  hidden?: boolean;
}

export interface CvSchool {
  id: string;
  title: string;
  school: string;
  place: string;
  from: string;
  to: string;
  hidden?: boolean;
}

export interface CvLanguage {
  name: string;
  /** Free words or a CEFR level: «madrelingua», «B1», «scolastico» */
  level: string;
}

/** «Il tuo CV» (#264): one column, or a side column with contacts, languages and certificates */
export type CvTemplate = 'single' | 'sidebar';
export type CvAccent = 'petrol' | 'blue' | 'green' | 'plum' | 'grey';

/** A picture found in a CV, for the browser to draw: rgba, its points as base64 (four bytes each) */
export interface CvPicture {
  width: number;
  height: number;
  rgba: string;
}

/** The CV as fields, kept for the profile (cv_docs), made into a PDF on this computer */
export interface CvDoc {
  name: string;
  /** Under the name: the work sought («Segretario/a, receptionist») */
  headline: string;
  email: string;
  phone: string;
  /** Town (and province), never the full address */
  town: string;
  /** A short presentation */
  summary: string;
  experiences: CvExperience[];
  education: CvSchool[];
  languages: CvLanguage[];
  /** Licences and certificates */
  certificates: CvPoint[];
  /** «Disponibile da subito, anche nel weekend» */
  availability: string;
  /** The sentence on the GDPR that Italian CVs usually end with */
  consent: boolean;
  template: CvTemplate;
  accent: CvAccent;
  /** «Metti la foto»: the profile's (profile_photos), never kept here */
  photo: boolean;
  /** The headings' language */
  lang: 'it' | 'en';
  updatedAt: string;
}

/** A group of jobs, as Eurostat has them (ISCO-08): managers, professionals, technicians, office work, services and shops… */
export type OccupationGroup = 'OC1' | 'OC2' | 'OC3' | 'OC4' | 'OC5' | 'OC6' | 'OC7' | 'OC8' | 'OC9';
export type AgeBand = 'Y_LT30' | 'Y30-49' | 'Y_GE50';

/** A pay of «La mia carriera», as the person wrote it: `gross` a year or `net` a month, never both, never a result */
export interface PayRow {
  id: string;
  /** The experience of «Il tuo CV» it is for */
  jobId: string;
  /** What that job was called: it names the pay once the job is gone from the CV */
  jobName: string;
  /** The month it began, YYYY-MM: it lasts until the next one of the same job, or the job's end */
  from: string;
  gross: number | null;
  net: { monthly: number; payments: number } | null;
  /** A week */
  hours: number;
}

/** «La mia carriera», kept apart from the CV and the profile (table career): those reach the AI, the CSV and Telegram */
export interface Career {
  pay: PayRow[];
  /** What the pay is compared with */
  group: OccupationGroup | null;
  age: AgeBand | null;
  updatedAt: string;
}

/** «CV per questo annuncio»: the same fields, in the order the AI picked for the posting, and what moved */
export interface CvForJob {
  doc: CvDoc;
  changes: string[];
}

/** A cover letter for one job, written by the local AI from the CV and the posting, editable */
/** How the cover letter sounds and how long it is (chosen next to «Scrivi la lettera») */
export interface LetterStyle {
  tone: 'formal' | 'warm';
  length: 'short' | 'normal' | 'detailed';
}

export interface CoverLetter {
  subject: string;
  /** For an email */
  email: string;
  /** Short version for a message (LinkedIn, WhatsApp, a contact form) */
  message: string;
  /** ISO time it was written or last edited */
  updatedAt: string;
  edited: boolean;
}

/** Telegram alerts of one profile */
export interface Notify {
  telegram: boolean;
  minScore: number;
  /** Short messages: title, company, place, score and link, without the AI's reasons (they speak about the CV) */
  brief?: boolean;
  /** One summary a day at this hour (0-23) instead of a message per job */
  digestHour?: number;
  /** Days without news after an application before a reminder to follow it up (0 or missing: none) */
  followUpDays?: number;
  /** This profile's own Telegram channel (id or @name); missing: the channel set in Impostazioni */
  chatId?: string;
}

/** What public pages say about an employer (server side, cached per company and town) */
export interface CompanyInfo {
  checkedAt: string;
  /** Its own website, when the posting's contact email or a link names it */
  site?: {
    url: string; title?: string; description?: string; text?: string;
    /**
     * Street addresses its home page writes with postcode and town, as written (site.ts siteAddresses); absent: read
     * before they were looked for (#110)
     */
    addresses?: string[];
  };
  /** A website named by a posting that couldn't be read, and when: not tried again for a while */
  siteTried?: { domain: string; at: string };
  /** Its Italian Wikipedia page */
  wiki?: { title: string; description?: string; extract: string; url: string };
  /** Web search results (Brave Search, only with the user's key; not kept) */
  web?: { title: string; url: string; snippet: string }[];
  /** When Brave Search was asked about it (even if it found nothing): absent, it was never searched */
  braveAt?: string;
  /** One or two sentences by the local AI on who it is */
  about?: string;
  /** The AI has summed up the sources (false: try again when the AI is back) */
  summarized?: boolean;
}

/** A job as seen by one profile: the job, its score and what the user did with it */
export interface Match {
  jobId: string;
  profileId: string;
  source: SourceId;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  postedAt: string | null;
  salary: string | null;
  contract: string | null;
  firstSeenAt: string;
  /** The last day to apply, inclusive, when the source states one (YYYY-MM-DD) */
  applyBy: string | null;
  /** When the source says the posting closed (ISO): it was then moved to «Scaduti» by itself, unless put back */
  closedAt: string | null;
  /**
   * What the source answered last when asked whether it still lists the posting (#240): when it last did, and since
   * when it no longer finds it (ISO). Through the posting's copies: a copy still listed first. Null when never asked.
   */
  openCheck: OpenCheck | null;
  status: MatchStatus;
  filterReason: string | null;
  score: number | null;
  track: string | null;
  reasons: string[];
  redFlags: string[];
  error: string | null;
  userState: UserState;
  /** Set once the user marks the job as applied (kept if they change their mind) */
  application: Application | null;
  notifiedAt: string | null;
  /** Where the source took the posting from, as it names it (freehire's "whatjobs-it", "teamtailor"); null: not said */
  via: string | null;
  /** Full posting text: only in GET /api/matches/:profileId/:jobId (not in lists or live updates) */
  description?: string | null;
  /** Email addresses and phone numbers written in the posting: only in GET /api/matches/:profileId/:jobId */
  contacts?: Contacts;
  /** The cover letter written for this job, if any: only in GET /api/matches/:profileId/:jobId */
  letter?: CoverLetter | null;
  /** «Preparati al colloquio» (#268), if written: only in GET /api/matches/:profileId/:jobId */
  interview?: InterviewPrep | null;
  trust: number | null;
  trustNotes: string[];
  /**
   * The rules found the employer left unnamed by a publisher that may not do so: «Azienda non indicata» (unless
   * the trust is under TRUST_MIN: then «Sospetto»), with a reminder to ask for the name (trustLevelOf)
   */
  anonymous: boolean;
  /** Address of the company from OpenStreetMap, when found */
  companyAddress: string | null;
  /** The business that hires: named in the posting, else the company field; null when the posting hides it */
  employer: string | null;
  /** Who published the posting for the employer (agency, recruiter, job platform), when it isn't the employer */
  publisher: string | null;
  /** What the posting says about an employer it doesn't name */
  employerAbout: string | null;
  /** Who the employer is, in a sentence or two (local AI, from its website, Wikipedia, web search) */
  companyAbout: string | null;
  /** The employer's own website and Wikipedia page, when found */
  companySite: string | null;
  companyWiki: string | null;
  /** When Brave Search was asked about the employer (dated, with its logo, in the details' «Azienda» box), null when never */
  companyBraveAt: string | null;
  /** Postings by the same company in the last COMPANY_WINDOW_DAYS days */
  companyPostings: number;
  telegramMessageId: number | null;
  /** A pending match deferred until then (e.g. waiting for the source to allow fetching its description) */
  retryAfter: string | null;
  /** Roles the posting hires for, picked by the LLM from JOB_ROLES (empty until scored) */
  roles: string[];
  /** Details read off the posting by the LLM (pay, CCNL, contract…), null until extracted */
  facts: JobFacts | null;
  /**
   * How the job is done, for the card's tag (#212): «Ibrido» when the posting says so, else remote when the source
   * lists it so, else what the posting says (workTags.ts); null when nobody says
   */
  workMode: WorkMode | null;
  /**
   * Where the employer is, for the card's tag (#212): a foreign country the location names («Spagna»); for a remote
   * job also «Italia», «Europa» or «Tutto il mondo». Null when the location doesn't say (an Italian town needs no tag)
   */
  country: string | null;
  /** The language the posting is written in when it isn't Italian (#212); null for Italian or a text too short to tell */
  language: PostingLanguage | null;
  /** The licences, certificates and availability the posting asks for (#265), read with fixed rules */
  asked?: Asked[];
  /** Pay to show (from the posting or estimated from the CCNL), null when unknown; computed by payView() */
  pay: PayView | null;
  /** Straight-line distance from the candidate's home, null when unknown (no home, remote, place not found) */
  distanceKm: number | null;
  /** True when measured to the company's address, false when to the town or district centre */
  distancePrecise: boolean;
  /** Workplace address, when known (typed by the user, found on OpenStreetMap or written in the posting) */
  workAddress: string | null;
  /** Where the workplace position comes from ('area': only the town or district) */
  workSource: WorkplaceSource;
  /** The district or village of the area the posting names ("Santa Giulia"), when it names one */
  workArea: string | null;
  /** Door-to-door minutes by bus with the profile's usual hours, when computed (on foot when busWalk) */
  busMinutes: number | null;
  /** The bus minutes are to the centre of the job's town (the posting gives no address) */
  busApprox: boolean;
  /** Walking all the way beats the buses: busMinutes are on foot */
  busWalk: boolean;
  /** Part-time job (contract, title or description): the itinerary assumes the part-time hours */
  partTime: boolean;
  /** The description is only the beginning of the posting (the job site cut it): read the rest on its page */
  excerpt: boolean;
  /** How the user rated it («Ti piace?»), null when not rated */
  rating: Rating | null;
  /** Points the profile's ratings added to (or took from) the fit: `score` includes them; 0 when none */
  tasteShift: number;
  /** Why, in a short Italian sentence (shown on the card only, never sent to Telegram); '' when they moved nothing */
  tasteNote: string;
}

// ---- Ratings and what the AI learns from them ---------------------------------------------------

/** Why a posting was rated as it was: the chips of «Perché?» (RATING_REASONS in rules.ts) */
export type RatingReason =
  | 'far' | 'low-pay' | 'hours' | 'not-my-job' | 'contract' | 'company' | 'like-role' | 'near-home' | 'good-pay';

/** A profile's rating of one posting: stars, and why (both optional but one of them) */
export interface Rating {
  /** 1 to 5; null: hidden with «Non mi interessa» without stars, a weak low rating */
  stars: number | null;
  reasons: RatingReason[];
  /** A few words of the user's own */
  note: string;
  /** When it was given or last changed (ISO) */
  at: string;
}

/** What the local AI learned from a profile's ratings, in short lists the user can correct */
export interface TasteSummary {
  likes: string[];
  dislikes: string[];
  /** What rules a posting out ("Lavoro di sera") */
  dealBreakers: string[];
}

/** GET /api/profiles/:id/taste: «Cosa l'AI ha imparato dai tuoi voti» */
export interface Taste {
  /** null: nothing learned yet (or reset) */
  summary: TasteSummary | null;
  /** Ratings the summary was last written from */
  builtFrom: number;
  /** When the AI wrote it or the user corrected it, null when never */
  updatedAt: string | null;
  /** Holds items the user wrote: the AI keeps them when it writes it again */
  edited: boolean;
  /** Ratings that count (given since the last reset), postings hidden with «Non mi interessa» included */
  ratings: number;
  /** Of these, given or changed since the summary was written */
  newSince: number;
  /** The AI is writing it now */
  learning: boolean;
  /** When the scores in «Da vedere» and «Salvati» were last adapted to the ratings, null when never */
  rescoredAt: string | null;
  /** «Quanto l'AI ti capisce» */
  agreement: Agreement;
  /**
   * How the rated postings shown to the AI next to a new one are picked: by what the postings say ('meaning': the
   * comparing model of Impostazioni → Modello AI is installed), or by roles and title words ('words')
   */
  examplesBy: 'meaning' | 'words';
}

/**
 * «Quanto l'AI ti capisce»: how often the score a posting had when it was rated is the one its stars ask for
 * (starsLevel). Every star rating of the profile counts, those given before «Ricomincia da zero» too.
 */
export interface Agreement {
  /** The newest star ratings compared (at most AGREEMENT_WINDOW) */
  rated: number;
  /** Of these, how many had the score their stars ask for */
  agree: number;
  /** The same for the AGREEMENT_WINDOW ratings before them, null when there are fewer than AGREEMENT_MIN */
  before: { rated: number; agree: number } | null;
}

// ---- People of the household (AUTH_MODE=household) ------------------------------------------------------

/** How people get in: 'none' (this computer freely, other devices with UI_PASSWORD) or 'household' (each person signs in) */
export type AuthMode = 'none' | 'household';
/** An admin manages Job Radar (Impostazioni, Stato, «Persone»); a member uses it */
export type UserRole = 'admin' | 'member';

/** A person of the household, as the sign-in screen shows them */
export interface Person {
  id: string;
  name: string;
  role: UserRole;
  /** Signing in asks for their PIN */
  hasPin: boolean;
}

/** A person to pick in «Chi sei?»: with their photo (a data: address), only on the computer where Job Radar runs */
export interface PersonToPick extends Person {
  photo?: string;
}

/** Who is signed in: their first profile, and its photo (a data: address), which is theirs too */
export interface Me extends Person {
  profileId: string | null;
  photo: string | null;
}

/** «Persone» in Impostazioni: a person and the profiles that are theirs */
export interface PersonDetail extends Person {
  profileIds: string[];
}

/**
 * «Persone» in Impostazioni: everyone, and every profile by name only, to give it to someone (an admin sees the
 * postings, CV and ratings of their own profiles and of nobody's, not of the others')
 */
export interface Household {
  people: PersonDetail[];
  /** cloud: the AI on the internet the profile uses, by whose key (null: this computer's); it stops when it changes hands */
  profiles: { id: string; name: string; cloud: 'own' | 'household' | null }[];
}

/** GET /api/auth: who is signed in, and what the sign-in screen asks */
export interface AuthState {
  mode: AuthMode;
  /** Who is signed in (always null with mode 'none') */
  user: Me | null;
  /** The household's password (UI_PASSWORD) comes first: another device, nobody signed in */
  door: boolean;
  /** Nobody can sign in yet: the first person (an admin) is created from this computer */
  firstRun: boolean;
  /** This computer's own browser (only it creates the first person) */
  thisComputer: boolean;
  /** Who can sign in, when no password is asked first; else POST /api/auth/people gives them */
  people: PersonToPick[] | null;
}

// ---- Job lists ----------------------------------------------------------------------------------

/** The rule that discarded a job (filters.ts on the server), stored apart from its wording */
export type FilterKind =
  | 'keyword' | 'blocked-place' | 'blocked-in-text' | 'abroad' | 'outside-remote-area' | 'not-remote' | 'out-of-area' | 'language'
  | 'title-missing' | 'title-word' | 'foreign-language';

/** Why the rule filters discarded a job: the rule, and the excluded word or the place that decided it */
export interface FilterResult {
  kind: FilterKind;
  value: string;
}

/**
 * GET /api/matches: every saved job, application and job in "Da vedere" (new, not filtered, first seen in
 * the last INBOX_DAYS days); the archive's lists are paged (GET /api/matches/archive)
 */
export interface MatchList {
  matches: Match[];
  /** Places of every posting found for the profile (archive included), most frequent first */
  seenPlaces: string[];
  /** How many postings each excluded word discarded (archive included), by word in lower case */
  exclusions: Record<string, number>;
  /** How many postings each left-out language discarded (#260) */
  languageExclusions: Partial<Record<PostingLanguage, number>>;
}

/** The archive's lists: hidden by the user, marked as expired, older than INBOX_DAYS days, discarded by the filters */
export type ArchiveBucket = 'hidden' | 'expired' | 'old' | 'filtered';
/** Every list a posting can be in */
export type Bucket = 'inbox' | 'saved' | 'applied' | ArchiveBucket;

/** The lists' orders (SORT_LABEL in rules.ts); 'stars': your own stars of «Ti piace?», the most first */
export type ListSort = 'score' | 'recent' | 'pay' | 'near' | 'stars';

/**
 * The quick filters above every list (QUICK_FILTER_TEST in rules.ts): the postings that say where the job is,
 * who the employer is, what it pays; the ones you gave stars to, and the scored ones you haven't yet
 */
export type QuickFilter = 'address' | 'employer' | 'pay' | 'rated' | 'unrated';

/** One page of an archive list, with the same filters as the other lists */
export interface ArchivePage {
  matches: Match[];
  /** Jobs in this list with these filters (all pages) */
  total: number;
  /** Jobs of `total` each quick filter keeps (with the quick filters already on) */
  quickCounts: Record<QuickFilter, number>;
  /** Jobs in each archive list, without filters */
  counts: Record<ArchiveBucket, number>;
  /** Places of the jobs in this list (without filters), most frequent first, for the zone filter */
  places: [string, number][];
}

// ---- Pay and posting details ------------------------------------------------------------------

export type PayPeriod = 'year' | 'month' | 'week' | 'day' | 'hour';

/** Pay as written in a posting (euro); min = max when it is one figure */
export interface PayAmount {
  min: number;
  max: number;
  period: PayPeriod;
  /** true = net, false = gross, null = not said */
  net: boolean | null;
}

export type ContractKind =
  | 'indeterminato' | 'determinato' | 'apprendistato' | 'stage' | 'somministrazione' | 'collaborazione' | 'partita-iva';
export type WorkMode = 'sede' | 'ibrido' | 'remoto';
/** A language a posting asks for (#212): the closed list the facts reader may name */
export type Language = 'it' | 'en' | 'de' | 'fr' | 'es' | 'pt' | 'nl' | 'ru' | 'zh' | 'ar';
/** The language a posting is written in when it isn't Italian (#212) */
export type PostingLanguage = Extract<Language, 'en' | 'de' | 'fr' | 'es'>;
/** How well: A1-A2, B1-B2, C1-C2 or fluent, native */
export type LanguageLevel = 'base' | 'buono' | 'ottimo' | 'madrelingua';
/** A language a posting asks for, with the level when it says one; `plus`: only welcome («gradito») */
export interface LanguageNeed {
  lang: Language;
  level: LanguageLevel | null;
  plus: boolean;
}

/** Details stated in a posting, read once per job by the local LLM (null / empty = not stated) */
export interface JobFacts {
  pay: PayAmount | null;
  /** Collective agreement as named in the posting ("Commercio", "Studi professionali"…) */
  ccnl: string | null;
  /** CCNL level as written: "4", "3S" (super), "6S", "D1", "Q" (quadro). Older facts may hold a number */
  level: string | number | null;
  contract: ContractKind | null;
  weeklyHours: number | null;
  workMode: WorkMode | null;
  /** Minimum years of experience asked (0 = none needed) */
  experienceYears: number | null;
  /** From BENEFITS */
  benefits: string[];
  /** The languages the posting asks for (#212), in its order; missing in facts read before they were (FACTS_VERSION 5) */
  languages?: LanguageNeed[];
  /** The business that will hire, when the text names it (the Company field may be an agency or the publishing site) */
  employer?: string | null;
  /** What the text says about the employer when it doesn't name it ("negozio di abbigliamento nel centro di Lecco") */
  employerAbout?: string | null;
  /** Published by an agency, recruiter or job platform for another business */
  intermediary?: boolean | null;
}

/** Pay chip on a card */
export interface PayView {
  /** Short text: "26.000–35.000 € lordi l'anno", "1.200–1.600 €/mese", "circa 25.000 € lordi l'anno" */
  label: string;
  /** Italian explanation (tooltip and details panel) */
  detail: string;
  /** Not written in the posting: estimated from the CCNL minimums */
  estimated: boolean;
  /** Yearly gross range in euro when it can be worked out, for sorting and comparing */
  ral: [number, number] | null;
  /** Estimated monthly take-home pay (netto in busta), from the yearly gross; null without one */
  netMonthly: [number, number] | null;
  /** Italian explanation of the net estimate and its assumptions */
  netDetail: string | null;
  /**
   * The written pay is below the national agreement's minimum (#266): why, in Italian (the CCNL, its level, the
   * minimum and what the posting offers). Missing when it isn't, or when the posting doesn't say enough to tell
   */
  belowMinimum?: string;
}

/** A place near the profile's town, with its distance from the town centre */
export interface NearPlace {
  name: string;
  km: number;
  /** Looks well known on OpenStreetMap (shown first; the others on request) */
  major?: boolean;
}

/** GET /api/areas: zones around the profile's town from OpenStreetMap, nearest first */
export interface AreaPlaces {
  town: string;
  /** What the distances are measured from: the profile's home (worked out locally) or the town centre */
  from?: 'home' | 'centre';
  /** Districts and neighbourhoods (OSM suburb, quarter, neighbourhood) */
  districts: NearPlace[];
  /** Towns, villages and hamlets with their own name (OSM city, town, village) */
  towns: NearPlace[];
  /** Why the lists are empty (Italian), when they are */
  note?: string;
}

// ---- AI models ---------------------------------------------------------------------------

/** A model the app can download (GET /api/models) */
export interface ModelChoice {
  /** File name without .gguf (the name llama-server's router knows it by), or Ollama's name for it */
  id: string;
  label: string;
  description: string;
  /** Download size, GB */
  sizeGb: number;
  installed: boolean;
  /** Proposed first: the catalog's recommended one, or the light one on a computer without a card for it */
  recommended?: boolean;
  /** Not in the catalog: a GGUF file found in the models folder, or a model downloaded by hand in Ollama */
  custom?: boolean;
}

/** GET /api/models */
export interface ModelsState {
  /** The AI server the models are for: llama.cpp's llama-server (files in models/) or Ollama (its own library) */
  server: 'llama' | 'ollama';
  /** Ollama is the AI server and doesn't answer (not installed yet, or not open): nothing is listed */
  off: boolean;
  /** Ollama has answered here before: installed, so «off» means not open (false for llama-server) */
  answered: boolean;
  /**
   * The system Job Radar runs on, for the steps to install Ollama there. Null in a container or WSL (the system
   * around it may be another) and on systems without an Ollama installer.
   */
  os: 'windows' | 'mac' | 'linux' | null;
  models: ModelChoice[];
  /** Model the scorer uses (id), null when none is chosen or installed, or the AI is off */
  current: string | null;
  /** «Vai avanti senza punteggi»: the AI on this computer is off until a model is chosen again */
  aiOff: boolean;
  /**
   * The small model that compares postings by what they say, to pick the rated ones most like a new posting (#104);
   * optional, never chosen as the AI. Null while Ollama doesn't answer.
   */
  comparer: ModelChoice | null;
  download: { id: string; received: number; total: number; error?: string } | null;
  /** Free space in the models folder, GB (null with Ollama, which keeps its models in its own folder) */
  freeGb: number | null;
  /** The app ships an AI of its own (the desktop app: engine.ts), to go to from an Ollama that is off */
  ownAi: boolean;
}

// ---- Settings (keys from the UI) --------------------------------------------------------------

/**
 * Where a key comes from: set in the app, in .env, or nowhere. 'both': the app's is in use and .env has one too, so
 * taking the app's away goes back to the .env one instead of leaving none
 */
export type SettingSource = 'app' | 'env' | 'both' | null;

/**
 * How the last search of a source that needs a key went, since its key was last changed in the app (null: no
 * search since, or never): `ok` when it answered, `keyRefused` when the site turned the key down (401/403)
 */
export interface KeySearch {
  at: string;
  ok: boolean;
  keyRefused: boolean;
}

/**
 * GET /api/settings: whether each key is set (never its value). A source that needs a key searches when it has one
 * and is switched on (`enabled`, on unless switched off here): switching it off keeps the key.
 */
export interface AppSettings {
  jooble: { source: SettingSource; enabled: boolean; lastSearch: KeySearch | null };
  /**
   * used / monthly: Brave searches made this month, and the most Job Radar makes; week / weekly: made this week,
   * and this week's share of the month; refreshMonths: after how many months a company is searched on Brave
   * again (0: never)
   */
  brave: { source: SettingSource; used: number; monthly: number; week: number; weekly: number; refreshMonths: number };
  /** everyHours: chosen interval between searches (null: as often as the free limit allows); minHours: that limit */
  adzuna: {
    appId: SettingSource; appKey: SettingSource; enabled: boolean; lastSearch: KeySearch | null; everyHours: number | null;
    minHours: number;
  };
  /**
   * warnChatId: the chat for technical warnings («Avvisi tecnici»), only set in the app. bot: the bot's @username as
   * Telegram last told it for the token in use (null: not asked yet, or Telegram didn't answer); botRefused: Telegram
   * turned that token down. toLink: a profile the person sees has nowhere for its alerts (no chat of its own and no
   * channel), so linking a chat is still to do
   */
  telegram: {
    token: SettingSource; chatId: SettingSource; warnChatId: SettingSource; bot: string | null; botRefused: boolean;
    toLink: boolean;
  };
  linkedin: { enabled: boolean; source: 'app' | 'env' };
  /** `companyPagesOnly`: leave out what freehire takes from other job sites (#255), off unless switched on */
  freehire: { enabled: boolean; companyPagesOnly: boolean };
  /** ClicLavoro Veneto: off unless switched on (here or with CLICLAVORO_ENABLED=true) */
  cliclavoro: { enabled: boolean };
}

/** GET /api/telegram/chats: a channel or group the bot was added to, or a private chat with it */
export interface TelegramChat {
  id: string;
  /** Its title (a private chat: the person's name or @username) as Telegram gave it */
  title: string;
  /** 'channel', 'group', 'supergroup' or 'private' */
  type: string;
  /** It is the channel set in Impostazioni */
  current: boolean;
  /** It is the chat set in «Avvisi tecnici» */
  warnings: boolean;
}

/** PUT /api/settings: only the fields to change; '' clears the value set in the app */
export interface SettingsUpdate {
  joobleKey?: string;
  braveKey?: string;
  adzunaAppId?: string;
  adzunaAppKey?: string;
  /** Hours between Adzuna searches, 1–24 (null: as often as the free limit allows) */
  adzunaEveryHours?: number | null;
  /** Months before a company is searched on Brave again: 1, 3, 6, 12, or 0 for never */
  braveRefreshMonths?: number;
  telegramToken?: string;
  telegramChatId?: string;
  /** The chat for technical warnings («Avvisi tecnici») */
  telegramWarnChatId?: string;
  /** Jooble and Adzuna on or off: off keeps the key */
  joobleEnabled?: boolean;
  adzunaEnabled?: boolean;
  linkedinEnabled?: boolean;
  freehireEnabled?: boolean;
  freehireCompanyPagesOnly?: boolean;
  cliclavoroEnabled?: boolean;
}

export interface SourceStatus {
  id: SourceId;
  label: string;
  enabled: boolean;
  running: boolean;
  pollMinutes: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  /** Postings it brought in the last 7 days that fit (score from SCORE_OK, trust from TRUST_MIN) */
  fitsWeek: number;
  /** Asked to slow down (rate limit, quota): paused until then, not broken */
  pausedUntil: string | null;
  /** When it searches next: its last search plus its interval, or the end of a pause; null when off or searching */
  nextRunAt: string | null;
  health: SourceHealth;
}

/**
 * How a source is doing, worked out once on the server. unused: switched on, but no profile lives where it searches
 * (ClicLavoro Veneto); partial: its last run worked, but some searches failed; failing: its last run failed entirely.
 */
export interface SourceHealth {
  state: 'off' | 'unused' | 'nokey' | 'searching' | 'paused' | 'partial' | 'failing' | 'ok';
  /** A few words next to the dot ("Attiva", "In pausa") */
  label: string;
  /** What is going on and whether to do anything, in plain words; null when there is nothing to add */
  note: string | null;
}

export type ScorerState = 'idle' | 'scoring' | 'llm-down';

/**
 * The AI isn't set up yet, which is not a breakdown: Ollama never answered here ('no-ollama': not installed, or never
 * opened), the AI server answers without a model to evaluate with ('no-model'), or the person chose to go on without
 * scores ('off')
 */
export type AiSetup = 'no-ollama' | 'no-model' | 'off';

/** A source a manual search did not start, and why (Italian, shown in the UI) */
export interface PollSkip {
  id: SourceId;
  reason: string;
}

/** POST /api/poll */
export interface PollResult {
  started: SourceId[];
  skipped: PollSkip[];
}

/** A problem «Stato» lists (#160) */
export interface StatusProblem {
  /** What is wrong, in plain words (Italian) */
  text: string;
  /** The error as it came (a site's, Telegram's): behind «Dettagli tecnici» */
  detail?: string;
  /** The button to where it is fixed: its words and the section of Impostazioni, or «Aggiornamenti» of Stato itself */
  action?: { label: string; section: 'modello' | 'fonti' | 'telegram' | 'aggiornamenti' };
}

/** GET /api/status */
export interface Status {
  version: string;
  /**
   * model: the model's name (catalog label or file), null when none is set up; msPerPosting: median time per
   * posting of the AI on this computer, null while not known; measuring: it is being timed on an invented posting;
   * setup: what is still to install before the AI can work (null: installed, though it may be down); noAi: the
   * profiles with no AI at all (#225), nothing installed here and no AI on the internet chosen, whose postings are
   * listed without a score (a signed-in person learns only about their own)
   */
  llm: { healthy: boolean; state: ScorerState; model: string | null; msPerPosting: number | null; measuring: boolean; setup: AiSetup | null; noAi: string[] };
  pending: number;
  /**
   * Limited free services: used and maximum (Brave this month, with this week's share; Adzuna today); null
   * when not in use
   */
  usage: {
    /** resetAt: when this week's share starts again (the local midnight after the week's last day) */
    brave: { used: number; max: number; week: number; weekly: number; resetAt: string } | null;
    /** resetAt: the next local midnight, when the day's count starts again */
    adzuna: { used: number; max: number; resetAt: string } | null;
  };
  /** What happened since local midnight and in the last 7 days, all profiles together */
  recent: { today: Recap; week: Recap };
  telegram: {
    /** A bot and the channel in Impostazioni */
    configured: boolean;
    /** A bot (a profile can have its own channel without the one in Impostazioni) */
    token: boolean;
    /** Why the buttons under the messages don't work now (Italian), if they don't */
    buttonsNote?: string;
  };
  /** Bus timetables imported: "Come arrivare" and the bus times are shown; whether they have ended, at least in part */
  transit: { available: boolean; ended: boolean };
  sources: SourceStatus[];
  /** What isn't working right now; empty when all is well */
  problems: StatusProblem[];
  /** Copies of the database in data/backups: when the newest was made (null: none yet) and how many there are */
  backup: { lastAt: string | null; count: number };
  /** Addresses to open Job Radar from a phone on the same network (empty: only from this computer) */
  lanUrls: string[];
  /** UI_PASSWORD lets other devices in and is shorter than UI_PASSWORD_MIN: a step in Stato (always false for a member) */
  weakPassword: boolean;
  /** What is happening in the background (the status icon in the header) */
  activity: Activity;
  /** The profiles that use the AI on the internet: the model, the calls and their cost (empty for a member) */
  cloudAi: CloudAiStatus[];
  /** Is there a newer Job Radar? */
  update: UpdateStatus;
  /** The desktop app's own settings (Impostazioni → «App sul computer»); null for other installs and for a member */
  desktop: DesktopApp | null;
}

/** The desktop app's folders it shows on request: its data (the .env, the CVs, the database) and the database's copies */
export type DesktopFolder = 'data' | 'backups';

/** The desktop app (#163), as its shell said (desktop.ts) */
export interface DesktopApp {
  /** It starts with the computer, without its window; null before the app said */
  startsWithComputer: boolean | null;
  /** The other devices of the home network reach it, with a password: Impostazioni → «Dal telefono» */
  phone: boolean;
  /** That password is set and long enough: opening it to the phone again doesn't ask for a new one */
  phonePassword: boolean;
}

/** The newest release of Job Radar, as GitHub gave it once a day (updates.ts) */
export interface UpdateStatus {
  /** The check is on (UPDATE_CHECK isn't false) */
  enabled: boolean;
  /** The newest release (url: its notes), null before the first check that worked */
  latest: { version: string; url: string; publishedAt: string } | null;
  /** The newest release is newer than this copy (never for a developer's build) */
  newer: boolean;
  /** This copy is a developer's build ("dev"), not a release */
  devBuild: boolean;
  /** The last check, and why it didn't work (Italian), if it didn't */
  checkedAt: string | null;
  error: string | null;
  /**
   * How this copy is updated: the script in its folder (the Docker image built here), a new download (the one-file
   * server, and the first desktop app, 0.53.0), the app itself with «Aggiorna ora» (the desktop app, #113), or the
   * guide (a ready-made image, the repository run by Node)
   */
  how: 'script' | 'download' | 'app' | 'guide';
  /** The releases page for a download or the app (when its update fails), else the guide */
  howUrl: string;
  /** How «Aggiorna ora» goes in the desktop app; null before it is pressed */
  install: UpdateInstall | null;
}

/** «Aggiorna ora» in the desktop app (#113), as the app tells the server how it goes (updates.ts) */
export interface UpdateInstall {
  /**
   * checking: the app asks GitHub for the newest version; downloading: `percent` says how far; installing: the server
   * stops and the app starts again with the new version; none: no newer version for this computer yet (its packages
   * aren't on the release); failed: `error` says why
   */
  state: 'checking' | 'downloading' | 'installing' | 'none' | 'failed';
  percent: number | null;
  /** Why it failed, as the app said it (technical, often English) */
  error: string | null;
}

/** Calls to the AI on the internet and their cost in dollars */
export interface CloudUsage {
  calls: number;
  cost: number;
}

/**
 * The credit left on a DeepSeek key, as DeepSeek's own API gave it (GET /user/balance, read once an hour at most):
 * one amount per currency the account holds (dollars or yuan)
 */
export interface CloudBalance {
  /** DeepSeek still answers this key's requests (false: the credit is finished) */
  available: boolean;
  amounts: { currency: string; total: number }[];
  /** Below about a week of use (LOW_BALANCE in shared/cloudAi.ts), or finished */
  low: boolean;
  checkedAt: string;
}

/** A profile's monthly spending limit on the AI on the internet, in dollars */
export interface CloudLimit {
  /** null: none */
  monthly: number | null;
  /** Who sets it: the person, for their own key (Profilo), or an admin, for the household's (Impostazioni) */
  from: 'own' | 'household';
  /** This month's cost reached it: the profile's AI work waits until the 1st, or until it is raised */
  reached: boolean;
}

/** A profile that uses the AI on the internet, as Stato shows it */
export interface CloudAiStatus {
  profileId: string;
  name: string;
  model: string;
  /** With the household's key, or its own */
  household: boolean;
  month: CloudUsage;
  total: CloudUsage;
  limit: CloudLimit;
  /** DeepSeek's credit on its key; null for Claude, or not read yet */
  balance: CloudBalance | null;
  /** Why its key, credit or model doesn't work now (Italian) */
  problem: string | null;
}

/**
 * The AI's current round of postings to evaluate: it starts when work appears and ends when nothing
 * ready is left. Postings deliberately waiting (a source asked to slow down) are counted apart, so the
 * round can reach 100%.
 */
export interface Recap {
  /** New postings (not duplicates) */
  found: number;
  /** Set aside by the rules (place, words to avoid) */
  filtered: number;
  /** Evaluated by the AI, among the postings found in the period */
  evaluated: number;
  /** From "Adatto" up and not suspicious, among the postings found in the period */
  good: number;
  /** Sent on Telegram */
  sent: number;
}

export interface ActivityQueue {
  phase: 'idle' | 'working' | 'llm-down' | 'waiting' | 'done';
  /** Changes when a new round starts (ISO), null without a round */
  startedAt: string | null;
  /** Evaluated in this round, and the round's size (evaluated + ready + coming back within minutes) */
  done: number;
  total: number;
  /** Ready to be evaluated now */
  ready: number;
  /** Estimated time to evaluate the ready ones (ms), null when unknown */
  etaMs: number | null;
}

export interface Activity {
  /** When the server computed this (ms): the newest one wins */
  at: number;
  queue: ActivityQueue;
  /** Postings waiting on purpose, soonest first: for a source (null: the AI will try again) */
  waiting: { source: SourceId | null; count: number; until: string }[];
  /** Sources searching right now */
  searching: SourceId[];
  /** Next scheduled search of an enabled source (ISO), null when none */
  nextSearchAt: string | null;
  /** Companies being looked up again on request (Impostazioni), null when not running */
  companies: { done: number; total: number } | null;
  /** Bus timetables being downloaded or read (Impostazioni → «Autobus»), null when not running */
  transit: TransitImport | null;
}

/** Which jobs' companies to look up again: saved or applied to, from "Adatto" up, or all the visible ones */
export type CompanyRefreshScope = 'saved' | 'good' | 'all';

export interface CompanyRefreshPlan {
  /** Companies never searched on Brave, for each choice */
  counts: Record<CompanyRefreshScope, number>;
  /** Brave searches left this week (its share of the month) */
  left: number;
  running: { done: number; total: number } | null;
  /** Why the last run stopped early (Italian), null when it ended normally */
  note: string | null;
}

// ---- "Come arrivare": bus itineraries -------------------------------------------------------

/** Day the itinerary is for (the timetable has different trips on each) */
export type TransitDay = 'weekday-school' | 'weekday-holiday' | 'saturday' | 'sunday';

/** A bus timetable (GTFS feed) of the Mobility Database's catalogue, as Impostazioni → «Autobus» lists it */
export interface TransitFeed {
  /** The catalogue's id ("mdb-123") */
  id: string;
  /** The transport company */
  provider: string;
  /** The feed's own name, empty when the catalogue gives none */
  name: string;
  /** Where it runs: the town, region and country the catalogue names */
  area: string;
  /** The licence's page, null when the catalogue doesn't say */
  license: string | null;
  /** No longer updated by its company (the catalogue's "inactive") */
  inactive: boolean;
}

/** Downloading and reading the chosen timetables, in the background */
export interface TransitImport {
  phase: 'catalog' | 'download' | 'read' | 'done' | 'failed';
  /** The company whose timetable is being downloaded or read (null: the catalogue, or finished) */
  feed: string | null;
  /** Timetables done, and how many there are */
  done: number;
  total: number;
  /** Bytes of the download in progress, and its size when known */
  received: number;
  size: number | null;
  /** Why it failed, in Italian; when done, the companies whose timetable couldn't be downloaded and stays as it was */
  error: string | null;
  /** When it finished (ISO) */
  at: string | null;
}

/** Impostazioni → «Autobus» */
export interface TransitFeedsState {
  /**
   * The timetable in use: where it comes from, until when all of it is valid, how many trips, and whether it is the feeds chosen here
   * (false: imported by hand with `npm run transit:import`); null: none, so no «Come arrivare»
   */
  current: { sources: string[]; validTo: string; trips: number; byApp: boolean } | null;
  /** The feeds chosen here, empty when none */
  chosen: TransitFeed[];
  /** When they were last checked for a new version (ISO) */
  checkedAt: string | null;
  /** The last import: running, done or failed (null: none since the server started) */
  job: TransitImport | null;
  /** How many profiles have their home's position: the feeds are found around them */
  homes: number;
}

/** Where the workplace position comes from, most reliable first */
/** How the workplace was found: typed by the user, the company on the map, written in the posting, the employer's
 * branch near the place the posting names (on the map), or only the area (that place's or the town's centre) */
export type WorkplaceSource = 'manual' | 'company' | 'posting' | 'site' | 'branch' | 'area';

export interface WalkLeg {
  kind: 'walk';
  /** "casa", "lavoro" or a stop name */
  from: string;
  to: string;
  minutes: number;
  meters: number;
}

/** The vehicle of a ride: the PDF timetables are buses, a GTFS feed says it per line */
export type TransitMode = 'bus' | 'train' | 'tram' | 'metro' | 'funicular' | 'cable' | 'ferry';

/** A ride on a bus, a train or another vehicle (`mode`) */
export interface BusLeg {
  kind: 'bus';
  mode: TransitMode;
  line: string;
  /** Route as printed in the timetable header ("Girasole_(G5/S.Mariano)-P.Italia") */
  route: string;
  /** Last stop of this trip: the direction shown on the bus */
  direction: string;
  from: string;
  /** "HH:MM" */
  departure: string;
  to: string;
  arrival: string;
  /** Stops after boarding, the alighting one included */
  stops: number;
  /** Stops in between where the bus stops */
  intermediate: string[];
  /** Where to read it: the page of the PDF ("orario urbano p. 24"), or whose timetable it is ("orari di Trenord") */
  source: string;
  /** Positions of the two stops are only indicative */
  fromApproximate: boolean;
  toApproximate: boolean;
}

export type Leg = WalkLeg | BusLeg;

export interface Itinerary {
  legs: Leg[];
  /** Time to leave (home or work), "HH:MM" */
  leave: string;
  /** Time of arrival at the destination */
  arrive: string;
  minutes: number;
  transfers: number;
  walkMeters: number;
  /** The recommended one (latest bus that arrives on time / first one back) */
  best?: boolean;
}

export interface Workplace {
  address: string | null;
  source: WorkplaceSource;
  /** Only the area (town or district centre) is known, or the street without a number */
  approximate: boolean;
  lat: number;
  lon: number;
}

/** «Posizione sbagliata?»: what the person says is wrong, the right address if they know it, a note */
export interface PlaceReportInput {
  /** The workplace itself */
  place: boolean;
  /** The km from home */
  km: boolean;
  /** The bus (or walking) minutes */
  bus: boolean;
  /** The right address ('' when not known): saved as the job's workplace too, as «Scrivi l'indirizzo giusto» */
  address: string;
  note: string;
}

/** How the home's point was placed: by the person (pinned), by the lookup (house, street, area), or not known (an older lookup) */
export type HomePoint = 'pinned' | HomePrecision | 'unknown';

/** Where a placed workplace comes from, the area split into the district or village the posting names and the town */
export type PlaceSource = Exclude<WorkplaceSource, 'area'> | 'place' | 'town';

/** A «Posizione sbagliata?» report as Stato lists it, with what the app used when it was made */
export interface PlaceReport {
  id: number;
  profileId: string;
  profileName: string;
  createdAt: string;
  wrong: { place: boolean; km: boolean; bus: boolean };
  rightAddress: string | null;
  note: string | null;
  /** Copies of the posting's: a report outlives it */
  title: string;
  company: string | null;
  location: string | null;
  /** What the app used: the workplace (source null: it could not place it), the distance, the bus, the home's point */
  used: {
    source: PlaceSource | null;
    address: string | null;
    lat: number | null;
    lon: number | null;
    /** Only the area, or a street without a house number */
    approximate: boolean;
    /** The version of the map lookup that placed the company or its branch (company.ts LOOKUP_VERSION) */
    lookupVersion: number | null;
    distanceKm: number | null;
    distancePrecise: boolean;
    busMinutes: number | null;
    busWalk: boolean;
    homePoint: HomePoint | null;
  };
  closedAt: string | null;
}

/**
 * How a profile's distances stand, over its scored postings from 50 that aren't hidden or expired (for a profile with no AI
 * at all, its unscored ones to see, saved or applied: #230): numbers only, no places
 */
export interface PlaceNumbers {
  profileId: string;
  name: string;
  /** How its home's point was placed; none: no home address */
  home: HomePoint | 'none';
  /** The postings counted (not remote) */
  total: number;
  /** Remote ones, left out of the rest */
  remote: number;
  /** With no distance at all */
  noDistance: number;
  /** With a distance «circa» (to the centre of a district, village or town) */
  approximate: number;
  /** Those with a distance, by where their workplace comes from */
  bySource: Record<PlaceSource, number>;
  /**
   * Why «solo il paese» (#110), over the `bySource.town` postings. The employer, each posting counted once: no company
   * or a staffing agency; a company the AI read as publishing for a client it doesn't name (`employerOf`: no
   * company_key, nothing to look up); an employer not looked up on the map yet; looked up and not found; or found yet
   * not used (far from the posting's area). Then, overlapping: the text the AI hasn't read for an address yet, and the
   * job sources
   */
  townWhy: {
    noEmployer: number;
    forClient: number;
    notChecked: number;
    notOnMap: number;
    other: number;
    textUnread: number;
    sources: Partial<Record<SourceId, number>>;
  };
  /** null: no bus for this profile (no timetable, or it doesn't go by bus) */
  bus: {
    /** Where the card should show a bus time (a distance is shown) */
    expected: number;
    missing: number;
    /** By bus, yet longer than walking the straight line would take (× 1.3, at 4.5 km/h) */
    slowerThanWalking: number;
    overAnHour: number;
  } | null;
}

/** GET /api/place-reports */
export interface PlaceCheck {
  profiles: PlaceNumbers[];
  /** Open reports, newest first */
  reports: PlaceReport[];
  /** Reports already looked at (kept 90 days) */
  closed: number;
}

/** GET /api/route */
export interface RouteResult {
  workplace: Workplace | null;
  day: TransitDay;
  start: string;
  end: string;
  /** Home → work, arriving by `start` (5 minutes early) */
  outbound: Itinerary[];
  /** Work → home, leaving after `end` */
  back: Itinerary[];
  /** Why a list is empty (Italian), when it is */
  outboundNote?: string;
  backNote?: string;
  /** Timetable in use, e.g. "Orario invernale 15/11/2026 - 8/6/2027" */
  timetable?: string;
}

/** A source's answer about whether it still lists a posting (Match.openCheck, #240) */
export interface OpenCheck {
  source: SourceId;
  /** When it last said it lists the posting */
  listedAt: string | null;
  /** Since when it no longer finds it: «Forse scaduto» on the card, never moved to «Scaduti» by this alone */
  missingSince: string | null;
}

// ---- The bell in the header (#262) --------------------------------------------------------------------------------

/**
 * What the bell tells: postings above the profile's alert score, an application to follow up, an interview coming or
 * just past, a newer version, a problem (the last two for whoever manages Job Radar)
 */
export type NotificationKind = 'postings' | 'follow-up' | 'interview' | 'update' | 'problem';

export interface AppNotification {
  id: number;
  kind: NotificationKind;
  /** The profile it is about; null: for whoever manages Job Radar */
  profileId: string | null;
  /** Italian, in plain words: «3 annunci nuovi da 80 in su» */
  text: string;
  /** The posting of a follow-up or an interview */
  jobId: string | null;
  /** When it happened, or last grew («annunci nuovi» counts on until read) */
  at: string;
  read: boolean;
  /** A problem that is over */
  ended: boolean;
}

export interface NotificationList {
  /** Newest first, at most NOTIFICATIONS_SHOWN */
  items: AppNotification[];
  /** How many are unread, the number on the bell */
  unread: number;
}
