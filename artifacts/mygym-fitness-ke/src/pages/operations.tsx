import { createContext, useContext, type ComponentType, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Redirect, useLocation } from 'wouter';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, ChevronLeft, ChevronRight, CircleAlert, Copy,
  Clock3, CreditCard, Dumbbell, Gauge, LoaderCircle, Menu, Pencil, Plus, QrCode, RefreshCw,
  MessageCircle, Search, ShieldCheck, UserCog, UserRound, UsersRound, Wallet, X,
  Download, LayoutGrid, List, ArrowDownUp,
} from 'lucide-react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import {
  getGetMemberDetailQueryKey, getListCheckInsQueryKey, getListMembersQueryKey,
  getListMembershipPlansQueryKey, getListPaymentsQueryKey, getListSubscriptionsQueryKey,
  useConfirmCheckIn, useCreateMember, useCreateMembershipPlan, useCreateSubscription,
  useGetCurrentStaff, useGetMemberDetail, useListCheckIns, useListMembers,
  useListMembershipPlans, useListPayments, useListSubscriptions, useLookupAttendance,
  useOverrideCheckIn, useRecordPayment, useRotateMemberQr, useUpdateMember,
  useUpdateMembershipPlan, useVoidPayment, customFetch,
} from '@workspace/api-client-react';
import type { AttendanceReview, MembershipPlan, MembershipPlanInput, PaymentMethod, CurrentStaff } from '@workspace/api-client-react';

export const StaffShellContext = createContext<ComponentType<{ staff: CurrentStaff; children: ReactNode }> | null>(null);

type Kind = 'members' | 'membership-plans' | 'subscriptions' | 'payments' | 'attendance' |
  'trainer-members' | 'workouts' | 'events' | 'staff';
const money = (value: number) => `KES ${new Intl.NumberFormat('en-KE').format(value)}`;
const date = (value?: string | null) => value ? new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' }).format(new Date(value)) : '—';
const time = (value?: string | null) => value ? new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' }).format(new Date(value)) : '—';
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const todayInNairobi = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
type WelcomeDraft = { memberId: string; link: string; message: string; whatsappUrl: string };
function welcomeDraft(memberId: string, name: string, phone: string, token: string, gymId: string): WelcomeDraft {
  const firstName = name.trim().split(/\s+/)[0] || 'there';
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const link = `${window.location.origin}${base}/onboarding/${encodeURIComponent(token)}?gym=${encodeURIComponent(gymId)}`;
  const message = `Hi ${firstName}! 👋 Welcome to MyGym Fitness KE.\n\nWe'd love to help you get started. Complete your fitness profile using the secure link below and we'll recommend a workout that matches your goals and availability.\n\n${link}\n\nOur trainers will be around to help you get started and stay consistent. 💪`;
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `254${digits.slice(1)}`;
  else if (!digits.startsWith('254')) digits = `254${digits}`;
  return { memberId, link, message, whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(message)}` };
}

function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={`op-notice ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'} data-testid={error ? 'status-operation-error' : 'status-operation-note'}>{error ? <CircleAlert size={17} /> : <ShieldCheck size={17} />}{children}</div>;
}
function serverError(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'data' in error) {
    const body = (error as { data?: unknown }).data;
    if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  }
  return fallback;
}
function LoadingRows() { return <div className="op-skeletons" aria-label="Loading records">{[1, 2, 3].map((n) => <div className="op-skeleton" key={n} />)}</div>; }
function Status({ value }: { value: string }) { return <span className={`op-status status-${value}`}>{value.replaceAll('_', ' ')}</span>; }
function Heading({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: ReactNode }) {
  return <header className="op-heading"><div><div className="op-eyebrow">{eyebrow}</div><h1>{title}</h1><p>{detail}</p></div>{action}</header>;
}
export function StaffFrame({ children, active }: { children: ReactNode; active: Kind }) {
  const staff = useGetCurrentStaff();
  const SharedShell = useContext(StaffShellContext);
  const [location] = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => setMobileNavOpen(false), [location]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const navigation = document.getElementById('operation-navigation');
    const focusable = navigation?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
    focusable?.[0]?.focus();
    const handleNavigationKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        mobileNavToggle.current?.focus();
        return;
      }
      if (event.key === 'Tab' && focusable?.length) {
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleNavigationKeys);
    return () => window.removeEventListener('keydown', handleNavigationKeys);
  }, [mobileNavOpen]);
  const allNav: [Kind, string, typeof UsersRound, Array<'owner' | 'receptionist' | 'trainer'>][] = [
    ['members', 'Members', UsersRound, ['owner', 'receptionist']],
    ['membership-plans', 'Plans', Dumbbell, ['owner', 'receptionist']],
    ['subscriptions', 'Subscriptions', CreditCard, ['owner', 'receptionist']],
    ['payments', 'Payments', Wallet, ['owner', 'receptionist']],
    ['attendance', 'Attendance', QrCode, ['owner', 'receptionist']],
    ['trainer-members', 'Fitness members', UsersRound, ['owner', 'trainer']],
    ['workouts', 'Workouts', Dumbbell, ['owner', 'trainer']],
    ['events', 'Events', CalendarDays, ['owner', 'receptionist', 'trainer']],
    ['staff', 'Staff', UserCog, ['owner']],
  ];
  const nav = staff.data ? allNav.filter(([, , , roles]) => roles.includes(staff.data!.role as 'owner' | 'receptionist' | 'trainer')) : [];
  const allowedRoute = nav.some(([key]) => key === active);
  if (staff.isLoading) return <div className="op-loading"><LoadingRows /></div>;
  if (staff.error || !staff.data) return <div className="op-loading"><Notice error>Staff access could not be confirmed. Refresh this page or sign in again.</Notice></div>;
  if (!allowedRoute || (location === '/settings/gym' && staff.data.role === 'trainer')) return <Redirect to="/dashboard" />;
  // All staff pages reuse the sidebar, filter, mobile drawer and top bar from AppShell.
  if (SharedShell) return <SharedShell staff={staff.data}>{children}</SharedShell>;
  return <div className={`op-workspace ${mobileNavOpen ? 'nav-open' : ''}`}>
    {mobileNavOpen && <button className="op-nav-scrim" onClick={() => { setMobileNavOpen(false); mobileNavToggle.current?.focus(); }} aria-label="Close navigation menu" />}
    <aside className="op-rail" id="operation-navigation"><Link href="/dashboard" className="op-brand" onClick={() => setMobileNavOpen(false)}><span className="op-brand-mark"><Dumbbell size={18} /></span><span><b>MyGym</b><small>FITNESS KE</small></span></Link>
      <div className="op-rail-caption">GYM OPERATIONS</div><nav>
        <Link href="/dashboard" className="op-nav" data-testid="link-overview" onClick={() => setMobileNavOpen(false)}><Gauge size={17} />Overview</Link>
        {nav.map(([key, label, Icon]) => {
          const href = key === 'trainer-members' ? '/trainer/members' : `/${key}`;
          return <Link key={key} href={href} className={`op-nav ${active === key ? 'current' : ''}`} data-testid={`link-${key}`} onClick={() => setMobileNavOpen(false)}><Icon size={17} />{label}</Link>;
        })}
      </nav>
      <div className="op-rail-bottom"><span className="op-avatar">{staff.data.name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span><span><b>{staff.data.name}</b><small>{staff.data.role}</small></span>{staff.data.role === 'owner' && <Link href="/settings/gym" aria-label="Gym settings" className="op-settings" data-testid="link-operation-settings" onClick={() => setMobileNavOpen(false)}>Settings</Link>}</div>
    </aside>
    <main className="op-main"><div className="op-topline">
      <button
        ref={mobileNavToggle}
        type="button"
        className="op-menu-toggle"
        aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
        aria-expanded={mobileNavOpen}
        aria-controls="operation-navigation"
        onClick={() => setMobileNavOpen((open) => !open)}
      >{mobileNavOpen ? <X size={18} /> : <Menu size={18} />}</button>
      <Link href="/dashboard" data-testid="link-back-overview"><ArrowLeft size={15} /> Overview</Link><span><i /> {staff.data.role} workspace</span>
    </div><div className="op-content">{children}</div></main>
  </div>;
}

export function MembersPage() { return <StaffFrame active="members"><Members /></StaffFrame>; }
function Members() {
  const client = useQueryClient();
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [mode, setMode] = useState<'new' | 'edit' | 'profile' | null>(null), [selected, setSelected] = useState('');
  const query = useListMembers({ search: search || undefined, page, pageSize: 10 });
  const profile = useGetMemberDetail(selected, { query: { queryKey: getGetMemberDetailQueryKey(selected), enabled: !!selected } });
  const create = useCreateMember(), update = useUpdateMember(), rotate = useRotateMemberQr();
  const wizardPlans = useListMembershipPlans();
  const wizardSubscription = useCreateSubscription();
  const [wizardStep, setWizardStep] = useState(0);
  const [wizardPlanId, setWizardPlanId] = useState('');
  const [wizardStart, setWizardStart] = useState(todayInNairobi);
  const [wizardSaving, setWizardSaving] = useState(false);
  const [name, setName] = useState(''), [phone, setPhone] = useState(''), [email, setEmail] = useState(''), [formError, setFormError] = useState(''), [success, setSuccess] = useState('');
  const [welcome, setWelcome] = useState<WelcomeDraft | null>(null);
  const [welcomeBusy, setWelcomeBusy] = useState(false);
  const [welcomeError, setWelcomeError] = useState('');
  const [welcomeCopied, setWelcomeCopied] = useState('');
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const [measurements, setMeasurements] = useState({weightKg:'',heightCm:'',bodyFatPercent:'',musclePercent:'',visceralFatLevel:''});
// MYGYM MEMBERS DIRECTORY REDESIGN — display logic injected inside Members()
  const [directoryView, setDirectoryView] = useState<'table' | 'cards'>('table');
  const [directoryFilter, setDirectoryFilter] = useState<'all' | 'active' | 'expiring' | 'expired' | 'no_plan'>('all');
  const [sortRecent, setSortRecent] = useState(true);
  type DirectoryMember = { planName: string | null; expiresOn: string | null; subscriptionStatus: string; lastCheckIn: string | null; visits30d: number };
  type DirectoryStats = { totalMembers: number; activeSubscriptions: number; visitors30d: number; newThisMonth: number; newPreviousMonth: number; checkInsToday: number; renewalsDue: number; planDistribution: {id:string;name:string;count:number;percentage:number}[]; memberDetails: Record<string, DirectoryMember> };
  const pageMemberIds = query.data?.items.map(m => m.id).join(',') ?? '';
  const insights = useQuery<DirectoryStats>({
    queryKey: ['mygym-member-insights', pageMemberIds],
    queryFn: () => customFetch<DirectoryStats>(`/api/members/directory-insights?memberIds=${encodeURIComponent(pageMemberIds)}`, {method:'GET', responseType:'json'}),
    enabled: !!query.data,
    staleTime: 30_000,
  });
  const stats = insights.data;
  const memberDetails = stats?.memberDetails ?? {};
  const filteredRows = [...(query.data?.items ?? [])].filter(m => {
    const state = memberDetails[m.id]?.subscriptionStatus;
    if (directoryFilter === 'all') return true;
    return directoryFilter === 'active' ? state === 'active' || state === 'expiring' : state === directoryFilter;
  }).sort((a,b) => sortRecent ? 0 : a.fullName.localeCompare(b.fullName));
  const planStats = (stats?.planDistribution ?? []).filter(p => p.count > 0);
  const maxPlanCount = Math.max(1, ...planStats.map(p=>p.count));
  const registeredDiff = stats ? stats.newThisMonth - stats.newPreviousMonth : null;
  function openMemberProfile(id:string){setSelected(id);setMode('profile');}
  function memberStatus(m: {id:string;status:string}) {
    return m.status === 'inactive' ? 'Inactive' : ({active:'Active',expiring:'Expiring',expired:'Expired',no_plan:'No plan',inactive:'Inactive'} as Record<string,string>)[memberDetails[m.id]?.subscriptionStatus] || '—';
  }
  function exportVisibleMembers() {
    const rows = [['Member ID','Name','Phone','Member status','Plan','Expires on','Last check-in','Visits 30 days'], ...filteredRows.map(m=>[m.memberNumber,m.fullName,m.phone,m.status,memberDetails[m.id]?.planName||'',memberDetails[m.id]?.expiresOn||'',memberDetails[m.id]?.lastCheckIn||'',String(memberDetails[m.id]?.visits30d ?? '')])];
    const contents = rows.map(row=>row.map(value=>`"${String(value).replaceAll('"','""')}"`).join(',')).join('\r\n');
    const file = new Blob([contents],{type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(file);
    const a=document.createElement('a');a.href=url;a.download=`mygym-members-page-${page}.csv`;a.click(); URL.revokeObjectURL(url);
  }

  const resetForm = () => { setName(''); setPhone(''); setEmail(''); setFormError(''); setAssessmentOpen(false); setMeasurements({weightKg:'',heightCm:'',bodyFatPercent:'',musclePercent:'',visceralFatLevel:''}); };
  const resetWizard = () => {setWizardStep(0);setWizardPlanId('');setWizardStart(todayInNairobi());};
  const parsedWeight = Number(measurements.weightKg);
  const parsedHeight = Number(measurements.heightCm);
  const previewBmi = measurements.weightKg && measurements.heightCm && parsedWeight > 0 && parsedHeight > 0
    ? (parsedWeight / ((parsedHeight / 100) ** 2)).toFixed(1) : '—';
  async function prepareWelcome(memberId: string, memberName: string, memberPhone: string) {
    setWelcomeBusy(true); setWelcomeError(''); setWelcomeCopied('');
    try {
      const issued = await customFetch<{ token: string; gymId?: string }>(`/api/members/${encodeURIComponent(memberId)}/onboarding-link`, {
        method: 'POST', responseType: 'json',
      });
      if (!issued.gymId) throw new Error("Missing gym context. Reopen your gym workspace and retry.");
      setWelcome(welcomeDraft(memberId, memberName, memberPhone, issued.token, issued.gymId));
      setSuccess('A fresh secure onboarding link is ready. Staff must send the message in WhatsApp.');
    } catch (error) {
      setWelcomeError(serverError(error, 'A new onboarding link could not be prepared.'));
    } finally {
      setWelcomeBusy(false);
    }
  }
  async function copyWelcome(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setWelcomeCopied(`${label} copied.`);
    } catch {
      setWelcomeCopied('Copy is unavailable in this browser. Select and copy the text manually.');
    }
  }
  async function revokeWelcome(memberId: string) {
    if (!window.confirm('Revoke this member’s active onboarding link? Anyone holding it will lose access.')) return;
    setWelcomeError('');
    try {
      const result = await customFetch<{ revoked: boolean }>(`/api/members/${encodeURIComponent(memberId)}/onboarding-link/revoke`, {
        method: 'POST', responseType: 'json',
      });
      if (result.revoked) {
        if (welcome?.memberId === memberId) setWelcome(null);
        setSuccess('The member’s active onboarding link has been revoked.');
      } else {
        setSuccess('There was no active onboarding link to revoke.');
      }
    } catch (error) {
      setWelcomeError(serverError(error, 'The onboarding link could not be revoked.'));
    }
  }

  function openEdit(id: string) {
    setSelected(id); const row = query.data?.items.find((item) => item.id === id);
    if (row) { setName(row.fullName); setPhone(row.phone); setEmail(row.email || ''); setMode('edit'); }
  }
  function validatePersonal() {
    if(name.trim().length<2){setFormError('Enter a name with at least 2 characters.');return false;}
    if(!/^(?:\+?254|0)(?:7|1)\d{8}$/.test(phone.trim().replace(/[\s()-]/g,''))){setFormError('Enter a valid Kenyan mobile number.');return false;}
    if(email.trim()&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())){setFormError('Enter a valid email address.');return false;}
    return true;
  }
  async function submitWizard(event: FormEvent) {
    event.preventDefault();
    if(wizardSaving)return;
    setFormError('');
    if(!validatePersonal()){setWizardStep(0);return;}
    if(wizardPlanId&&!wizardStart){setFormError('Select a membership start date.');return;}
    const fields = Object.entries(measurements).filter(([,v])=>v.trim()!=='');
    const values = Object.fromEntries(fields.map(([k,v])=>[k,Number(v)]));
    const memberData = {fullName:name.trim(),phone:phone.trim(),email:email.trim()||null,initialAssessment:fields.length?(values as {weightKg?:number;heightCm?:number;bodyFatPercent?:number;musclePercent?:number;visceralFatLevel?:number}):null};
    setWizardSaving(true);
    let createdId:string|undefined;
    try {
      const created=await create.mutateAsync({data:memberData});
      createdId=created.id;
      if(created.onboardingToken && (created as typeof created & {gymId?: string}).gymId) setWelcome(welcomeDraft(created.id, name, phone, created.onboardingToken, (created as typeof created & {gymId: string}).gymId));
      else setWelcome(null);
      if(wizardPlanId){
        try {await wizardSubscription.mutateAsync({memberId:created.id,data:{planId:wizardPlanId,startsOn:wizardStart}});}
        catch(error){setSuccess(`Member registered, but the membership could not be assigned. Open Subscriptions to assign it manually. ${serverError(error,'')}`);setMode(null);resetForm();resetWizard();return;}
      }
      setSuccess(wizardPlanId?'Member registered and membership assigned. Prepare the WhatsApp welcome below.':'Member registered. Prepare the WhatsApp welcome below.');
      setMode(null);resetForm();resetWizard();
    } catch(error) {
      if(!createdId)setFormError(serverError(error,'Member could not be registered. Please check the details.'));
    } finally {
      await client.invalidateQueries({queryKey:getListMembersQueryKey()}); await client.invalidateQueries({queryKey:['mygym-member-insights']});
      await client.invalidateQueries({queryKey:getListSubscriptionsQueryKey()});
      setWizardSaving(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setFormError(''); setSuccess('');
    const normalizedPhone = phone.trim().replace(/[\s()-]/g, '');
    if (name.trim().length < 2) { setFormError('Enter a name with at least 2 characters.'); return; }
    if (!/^(?:\+?254|0)(?:7|1)\d{8}$/.test(normalizedPhone)) { setFormError('Enter a valid Kenyan mobile number.'); return; }
    const fields = Object.entries(measurements).filter(([, value]) => value.trim() !== '');
    const assessment = Object.fromEntries(fields.map(([key, value]) => [key, Number(value)]));
    const data = mode === 'new' ? {
      fullName: name.trim(), phone: phone.trim(), email: email.trim() || null,
      initialAssessment: fields.length ? (assessment as {weightKg?:number;heightCm?:number;bodyFatPercent?:number;musclePercent?:number;visceralFatLevel?:number}) : null,
    } : { fullName: name.trim(), phone: phone.trim(), email: email.trim() || null };

    const opts = { onSuccess: async (created: { id: string; fullName: string; phone: string; onboardingToken?: string | null; gymId?: string | null }) => { await client.invalidateQueries({ queryKey: getListMembersQueryKey() }); if (selected) await client.invalidateQueries({ queryKey: getGetMemberDetailQueryKey(selected) }); setMode(null); resetForm(); if(mode==='new'&&created.onboardingToken&&created.gymId)setWelcome(welcomeDraft(created.id,created.fullName,created.phone,created.onboardingToken,created.gymId)); setSuccess(mode === 'edit' ? 'Member details updated.' : 'Member registered. Prepare the WhatsApp welcome below.'); }, onError: (error: unknown) => setFormError(serverError(error, 'Could not save this member. Check the details and try again.')) };
    if (mode === 'edit') update.mutate({ memberId: selected, data }, opts); else create.mutate({ data }, opts);
  }
  return <>
    {success && <Notice>{success}</Notice>}
    {welcome && <section className="op-welcome-card" aria-label="Prepared WhatsApp welcome">
      <div className="op-welcome-heading"><span><MessageCircle size={18}/></span><div><b>WhatsApp welcome is ready</b><small>Prepared only — the receptionist must press Send in WhatsApp. MyGym does not track delivery.</small></div></div>
      <label>Secure onboarding link<input readOnly value={welcome.link} onFocus={(event)=>event.currentTarget.select()} /></label>
      <div className="op-welcome-actions">
        <button className="op-button op-primary" onClick={()=>window.open(welcome.whatsappUrl,'_blank','noopener,noreferrer')}><MessageCircle size={15}/> Open WhatsApp</button>
        <button className="op-button op-light" onClick={()=>copyWelcome(welcome.message,'Welcome message')}><Copy size={15}/> Copy message</button>
        <button className="op-button op-light" onClick={()=>copyWelcome(welcome.link,'Onboarding link')}><Copy size={15}/> Copy link</button>
        <button className="op-button op-light" onClick={()=>revokeWelcome(welcome.memberId)}><X size={15}/> Revoke link</button>
      </div>
      {welcomeCopied&&<small className="op-welcome-feedback" role="status">{welcomeCopied}</small>}
      {welcomeError&&<small className="op-error-inline" role="alert">{welcomeError}</small>}
      <details><summary>Preview message</summary><p>{welcome.message}</p></details>
    </section>}
    <section className="mg-directory" aria-label="Members directory">
      <div className="mg-directory-header">
        <div><span className="mg-kicker">DIRECTORY HUB</span><h1>Members</h1><p><b>{stats?.totalMembers?.toLocaleString('en-KE') ?? '—'} total members</b> · {stats?.checkInsToday ?? '—'} check-ins today</p></div>
        <div className="mg-dir-header-actions">
          <div className="mg-dir-tabs" role="group" aria-label="Membership filters">
            {([['all','All members'],['active','Active'],['expiring','Expiring'],['expired','Expired'],['no_plan','No plan']] as const).map(([value,label])=><button key={value} type="button" className={directoryFilter===value?'is-active':''} aria-pressed={directoryFilter===value} onClick={()=>setDirectoryFilter(value)}>{label}</button>)}
          </div>
          <button type="button" className="mg-dir-action" onClick={exportVisibleMembers} disabled={!filteredRows.length} title="Export members shown on this page"><Download size={15}/> Export page</button>
          <button type="button" className="mg-dir-register" onClick={()=>{resetForm();resetWizard();setSelected('');setMode('new')}} data-testid="button-register-member"><Plus size={15}/> Register member</button>
        </div>
      </div>
      <div className="mg-dir-search"><Search size={20}/><input value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}} placeholder="Search member name, unique member ID, or phone number…" aria-label="Search members"/><span>{query.data?.total?.toLocaleString('en-KE') ?? '—'} RESULTS</span>{search&&<button onClick={()=>{setSearch('');setPage(1)}} aria-label="Clear search"><X size={15}/></button>}</div>
      <div className="mg-analytics">
        <article className="mg-feature-analytics">
          <div className="mg-feature-top"><div><span className="mg-card-label">TOTAL MEMBERS</span><span className="mg-live-tag">FROM YOUR GYM</span><p>Registered gym community and attendance activity</p></div><span className="mg-feature-chip">{stats?.checkInsToday ?? '—'} check-ins today</span></div>
          <div className="mg-feature-body"><div><strong>{stats?.totalMembers?.toLocaleString('en-KE') ?? '—'}</strong><span className="mg-feature-growth">{stats?.activeSubscriptions ?? '—'} with current subscriptions</span><small>{stats?.visitors30d ?? '—'} unique members checked in over the last 30 days</small></div><div className="mg-orbit" aria-hidden="true"><i/><i/><i/><i/><span><UsersRound size={21}/></span></div></div>
          <div className="mg-feature-bottom"><div><span>MEMBERS ACTIVE IN LAST 30 DAYS</span><b>{stats && stats.totalMembers ? Math.round(stats.visitors30d/stats.totalMembers*100) : 0}%</b></div><div className="mg-progress"><i style={{width:`${stats?.totalMembers ? Math.min(100,Math.round(stats.visitors30d/stats.totalMembers*100)):0}%`}}/></div></div>
        </article>
        <article className="mg-plan-card"><div className="mg-card-label">USERS BY PLAN</div><p>Current memberships</p><div className="mg-plan-bubbles">{planStats.length?planStats.slice(0,5).map((plan,i)=><div key={plan.id} className={`mg-plan-bubble mg-plan-${i%5}`} style={{width:`${Math.max(69,Math.round(75+50*Math.sqrt(plan.count/maxPlanCount)))}px`,height:`${Math.max(69,Math.round(75+50*Math.sqrt(plan.count/maxPlanCount)))}px`}} title={`${plan.name}: ${plan.count} members`}><strong>{plan.count.toLocaleString('en-KE')}</strong><span>{plan.name}</span></div>):<span className="mg-muted">No membership data yet</span>}</div><div className="mg-plan-footer">Based on Membership Plans · {stats?.activeSubscriptions ?? '—'} current subscriptions</div></article>
        <div className="mg-side-stats"><article className="mg-signup-card"><span className="mg-card-label">NEW THIS MONTH</span><strong>{stats?.newThisMonth ?? '—'}</strong><div className="mg-mini-spark" aria-hidden="true"><svg viewBox="0 0 126 36"><path d="M2 28 C18 30 27 18 40 21 S63 4 77 13 S100 32 124 5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/></svg></div><small>{registeredDiff===null?'—':registeredDiff>=0?`+${registeredDiff}`:registeredDiff} compared with last month</small></article><article className="mg-pending-card"><span className="mg-card-label">PENDING ACTIONS <Clock3 size={14}/></span><div><strong>{stats?.renewalsDue ?? '—'}<small>renewals due in 7 days</small></strong><strong>{stats?.checkInsToday ?? '—'}<small>check-ins today</small></strong></div><div className="mg-pending-meter"><i/></div></article></div>
      </div>
      <div className="mg-results-bar"><span>Showing <b>{filteredRows.length}</b> of {query.data?.total ?? 0} members · Page {page}</span><div className="mg-view-controls"><button type="button" aria-label="Table view" aria-pressed={directoryView==='table'} title="Table view" className={directoryView==='table'?'selected':''} onClick={()=>setDirectoryView('table')}><List size={17}/></button><button type="button" aria-label="Card view" aria-pressed={directoryView==='cards'} title="Card view" className={directoryView==='cards'?'selected':''} onClick={()=>setDirectoryView('cards')}><LayoutGrid size={17}/></button><button className="mg-sort" type="button" onClick={()=>setSortRecent(value=>!value)}><ArrowDownUp size={15}/>{sortRecent?'Recent':'Name'}</button></div></div>
      {insights.isError&&<Notice error>Member analytics could not be loaded. The directory remains available.</Notice>}
      {query.isLoading?<LoadingRows/>:query.error?<Notice error>Member records could not be loaded. <button onClick={()=>query.refetch()}>Try again</button></Notice>:!filteredRows.length?<div className="op-empty"><UsersRound size={25}/><b>No members in this view</b><p>{search?'Try another search.':'Change the filter or register a member.'}</p></div>:directoryView==='table'?<div className="op-table-wrap"><table className="op-table mg-members-table"><thead><tr><th>MEMBER NAME & ID</th><th>CONTACT</th><th>CURRENT PLAN</th><th>VALIDITY / EXPIRY</th><th>STATUS</th><th>USAGE (30D)</th><th>ACTIONS</th></tr></thead><tbody>{filteredRows.map(m=>{const info=memberDetails[m.id];return <tr key={m.id} data-testid={`row-member-${m.id}`}><td><button className="op-person" onClick={()=>openMemberProfile(m.id)} data-testid={`button-profile-${m.id}`}><span className="op-initials">{m.initials}</span><span><b>{m.fullName}</b><small>{m.memberNumber}</small></span></button></td><td>{m.phone}</td><td><span className="mg-plan-label">{info?.planName||'Not assigned'}</span></td><td>{info?.expiresOn?date(`${info.expiresOn}T12:00:00Z`):'—'}</td><td><span className={`mg-subscription-state mg-state-${info?.subscriptionStatus||'unknown'}`}>{memberStatus(m)}</span></td><td><div className="mg-usage"><b>{info?.visits30d??'—'} visits</b><small>{info?.lastCheckIn?`Last: ${date(info.lastCheckIn)}`:'No visits'}</small></div></td><td className="op-row-actions"><button className="op-icon-button" aria-label={`Edit ${m.fullName}`} onClick={()=>openEdit(m.id)} data-testid={`button-edit-member-${m.id}`}><Pencil size={15}/></button><button className="op-text-button" onClick={()=>openMemberProfile(m.id)} data-testid={`button-view-member-${m.id}`}>View <ArrowRight size={14}/></button></td></tr>})}</tbody></table></div>:<div className="mg-member-grid">{filteredRows.map(m=>{const info=memberDetails[m.id];return <article key={m.id} className="mg-member-tile"><div className="mg-tile-top"><span className="op-initials">{m.initials}</span><span className={`mg-subscription-state mg-state-${info?.subscriptionStatus||'unknown'}`}>{memberStatus(m)}</span></div><b>{m.fullName}</b><small>{m.memberNumber}</small><div className="mg-tile-plan"><span>{info?.planName||'Not assigned'}</span><span>Expires {info?.expiresOn?date(`${info.expiresOn}T12:00:00Z`):'—'}</span></div><span className="mg-tile-phone">{m.phone}</span><p>{info?.visits30d??'—'} check-ins in the last 30 days</p><div className="mg-tile-actions"><button type="button" className="op-icon-button" onClick={()=>openEdit(m.id)} aria-label={`Edit ${m.fullName}`}><Pencil size={15}/></button><button type="button" onClick={()=>openMemberProfile(m.id)} className="op-text-button">View profile <ArrowRight size={14}/></button></div></article>})}</div>}
      <div className="op-pagination"><span>Page {page} of {Math.max(1,Math.ceil((query.data?.total||0)/10))}</span><div><button disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={16}/> Previous</button><button disabled={page>=Math.ceil((query.data?.total||0)/10)} onClick={()=>setPage(p=>p+1)}>Next <ChevronRight size={16}/></button></div></div>
    </section>
    {mode === 'edit' && <div className="op-overlay"><section className="op-dialog op-edit-member-dialog"><button className="op-close" onClick={() => setMode(null)} aria-label="Close" data-testid="button-close-member-form"><X size={18}/></button><div className="op-modal-kicker">MEMBER DETAILS</div><h2>Edit member</h2><p>Update the member’s contact information.</p><form className="op-form" onSubmit={submit}><label>Full name<input value={name} onChange={e=>setName(e.target.value)} required minLength={2} maxLength={160}/></label><label>Phone number<input value={phone} onChange={e=>setPhone(e.target.value)} required minLength={9} maxLength={20}/></label><label>Email <span className="op-optional">Optional</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>{formError && <Notice error>{formError}</Notice>}<div className="op-form-actions"><button type="button" className="op-button op-light" onClick={()=>setMode(null)}>Cancel</button><button className="op-button op-primary" disabled={update.isPending}>Save changes</button></div></form><MemberSubscriptionEditor memberId={selected}/></section></div>}
    {mode === 'new' && <div className="op-overlay op-wizard-overlay">
      <section className="op-dialog op-registration-wizard" role="dialog" aria-modal="true" aria-labelledby="op-registration-title">
        <div className="op-wizard-heading"><UserRound size={22}/><h2 id="op-registration-title">Register a new gym member</h2><button type="button" className="op-wizard-close" aria-label="Close registration" onClick={()=>setMode(null)}><X size={19}/></button></div>
        <nav className="op-wizard-steps" aria-label="Registration steps">{(['Personal details','Fitness assessment','Membership'] as const).map((label,i)=><button key={label} type="button" className={`op-wizard-step ${wizardStep===i?'is-current':''} ${wizardStep>i?'is-past':''}`} onClick={()=>{if(i===0 || wizardStep!==0 || validatePersonal()) {setFormError('');setWizardStep(i);}}} aria-current={wizardStep===i?'step':undefined}><span>{i+1}. {label}</span><i/></button>)}</nav>
        <form className="op-wizard-form" onSubmit={submitWizard}>
          {wizardStep===0 && <div className="op-wizard-personal">
            <label>Full name<input type="text" value={name} onChange={e=>setName(e.target.value)} required minLength={2} maxLength={160} placeholder="Full name" data-testid="input-member-name"/></label>
            <label>Phone number<input type="tel" value={phone} onChange={e=>setPhone(e.target.value)} required placeholder="07XX XXX XXX" data-testid="input-member-phone"/></label>
            <label>Email <span className="op-wizard-optional">Optional</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com" data-testid="input-member-email"/></label>
          </div>}
          {wizardStep===1 && <div className="op-wizard-metrics">
            {([['weightKg','Weight','kg'],['heightCm','Height','cm'],['bodyFatPercent','Body fat','%'],['musclePercent','Muscle','%'],['visceralFatLevel','Visceral fat','level']] as const).map(([key,label,unit])=><label key={key}>{label}<input type="number" min={key==='weightKg'||key==='heightCm'?'0.01':'0'} max={key==='weightKg'?'500':key==='heightCm'?'300':'100'} step="any" inputMode="decimal" placeholder={unit} value={measurements[key]} onChange={e=>setMeasurements(prev=>({...prev,[key]:e.target.value}))} data-testid={`input-fitness-${key}`}/></label>)}
            <div className="op-wizard-bmi" aria-live="polite"><span>BMI</span><strong>{previewBmi==='—'?'Auto-calculated':previewBmi}</strong></div>
          </div>}
          {wizardStep===2 && <div className="op-wizard-membership">
            <label>Membership plan <span className="op-wizard-optional">Optional</span><select value={wizardPlanId} onChange={e=>setWizardPlanId(e.target.value)} data-testid="select-registration-plan"><option value="">Assign a plan later</option>{wizardPlans.data?.filter(plan=>plan.isActive).map(plan=><option key={plan.id} value={plan.id}>{plan.name} — {money(plan.monthlyPriceKes)}</option>)}</select></label>
            {wizardPlanId && <label>Membership starts on<input type="date" value={wizardStart} onChange={e=>setWizardStart(e.target.value)} required data-testid="input-registration-start"/></label>}
            <p className="op-wizard-hint">{wizardPlanId?'A one-month subscription will be created after the member is registered.':'You can register now and assign a membership from Subscriptions later.'}</p>
          </div>}
          {formError && <div className="op-wizard-error" role="alert">{formError}</div>}
          <div className="op-wizard-footer"><span>{wizardStep===1?'Optional during registration; recorded as the initial assessment':wizardStep===2?'Payment is recorded separately in Payments.':'Member registration'}</span><div className="op-wizard-buttons">{wizardStep>0 && <button type="button" className="op-wizard-back" disabled={wizardSaving} onClick={()=>{setFormError('');setWizardStep(wizardStep-1)}}>Back</button>}{wizardStep<2?<button type="button" className="op-wizard-next" onClick={()=>{if(wizardStep===0&&!validatePersonal()) return;setFormError('');setWizardStep(wizardStep+1)}}>Next step <ArrowRight size={18}/></button>:<button type="submit" className="op-wizard-next" disabled={wizardSaving||create.isPending||wizardSubscription.isPending} data-testid="button-save-member">{wizardSaving?'Registering…':'Register member'} <ArrowRight size={18}/></button>}</div></div>
        </form>
      </section>
    </div>}
    {mode === 'profile' && <div className="op-overlay"><section className="op-dialog op-profile-dialog"><button className="op-close" onClick={() => setMode(null)} aria-label="Close profile" data-testid="button-close-member-profile"><X size={18} /></button>{profile.isLoading ? <LoadingRows /> : profile.error || !profile.data ? <Notice error>Member profile unavailable. Close and try again.</Notice> : <><div className="op-modal-kicker">MEMBER PROFILE</div><h2>{profile.data.fullName}</h2><p>{profile.data.memberNumber} · Registered {date(profile.data.registeredAt)}</p><div className="op-profile-grid"><div className="op-profile-details"><div><small>Phone</small><b>{profile.data.phone}</b></div><div><small>Email</small><b>{profile.data.email || 'Not provided'}</b></div><div><small>Membership status</small><Status value={profile.data.status} /></div>{profile.data.latestAssessment && <div className="op-latest-assessment"><small>Initial/latest fitness assessment</small><b>{profile.data.latestAssessment.weightKg ?? '—'} kg · BMI {profile.data.latestAssessment.bmi ?? '—'}</b><small>Height: {profile.data.latestAssessment.heightCm ?? '—'} cm · Body fat: {profile.data.latestAssessment.bodyFatPercent ?? '—'}% · Muscle: {profile.data.latestAssessment.musclePercent ?? '—'}% · Visceral fat: {profile.data.latestAssessment.visceralFatLevel ?? '—'}</small></div>}<button className="op-button op-primary" onClick={()=>prepareWelcome(profile.data!.id,profile.data!.fullName,profile.data!.phone)} disabled={welcomeBusy||profile.data.status!=='active'}><MessageCircle size={15}/>{welcomeBusy?'Preparing link…':'Send Welcome via WhatsApp'}</button><button className="op-button op-light" onClick={()=>revokeWelcome(profile.data!.id)}><X size={15}/>Revoke active onboarding link</button>{welcomeError&&<span className="op-error-inline">{welcomeError}</span>}<button className="op-button op-light" onClick={() => openEdit(profile.data!.id)} data-testid="button-edit-profile">Edit member</button></div><div className="op-qr-card"><QRCodeSVG value={profile.data.qrToken} size={148} level="M" data-testid="qr-member-token" /><b>Member access card</b><small>Keep this code private.</small><button className="op-text-button" onClick={() => { if (window.confirm('Rotate this QR card? The current code will stop working.')) rotate.mutate({ memberId: profile.data!.id }, { onSuccess: async () => { await client.invalidateQueries({ queryKey: getGetMemberDetailQueryKey(profile.data!.id) }); setSuccess('QR access card rotated.'); }, onError: (error: unknown) => setFormError(serverError(error, 'QR card could not be rotated.')) }); }} disabled={rotate.isPending} data-testid="button-rotate-qr"><RefreshCw size={14} /> {rotate.isPending ? 'Rotating…' : 'Rotate QR card'}</button>{formError && <span className="op-error-inline">{formError}</span>}</div></div><MemberFitnessPanel memberId={selected}/></>}</section></div>}
  </>;
}

// MYGYM_TASK5_ASSESSMENTS_V1
interface AssessmentItem {
  id: string;
  recordedAt: string;
  weightKg: number | null;
  heightCm: number | null;
  bmi: number | null;
  bodyFatPercent: number | null;
  musclePercent: number | null;
  visceralFatLevel: number | null;
}
type AssessmentFields = 'weightKg'|'heightCm'|'bodyFatPercent'|'musclePercent'|'visceralFatLevel';
const assessmentFields: {key:AssessmentFields;label:string;unit:string}[] = [
  {key:'weightKg',label:'Weight',unit:'kg'}, {key:'heightCm',label:'Height',unit:'cm'},
  {key:'bodyFatPercent',label:'Body fat',unit:'%'}, {key:'musclePercent',label:'Muscle',unit:'%'},
  {key:'visceralFatLevel',label:'Visceral fat',unit:'level'},
];
const freshMeasurements = () => ({weightKg:'',heightCm:'',bodyFatPercent:'',musclePercent:'',visceralFatLevel:''});
function MemberFitnessPanel({memberId}:{memberId:string}) {
  const client = useQueryClient();
  const [adding,setAdding] = useState(false);
  const [values,setValues] = useState(freshMeasurements);
  const [message,setMessage] = useState('');
  const endpoint=`/api/members/${encodeURIComponent(memberId)}/fitness-assessments`;
  const query=useQuery({
    queryKey:['fitness-assessments',memberId],
    queryFn:()=>customFetch<{items:AssessmentItem[]}>(endpoint,{responseType:'json'}),
  });
  const create=useMutation({
    mutationFn:(data:Partial<Record<AssessmentFields,number>>)=>customFetch<AssessmentItem>(endpoint,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),responseType:'json',
    }),
    onSuccess:async()=>{
      setAdding(false);setValues(freshMeasurements());setMessage('Fitness assessment saved.');
      await client.invalidateQueries({queryKey:['fitness-assessments',memberId]});
      await client.invalidateQueries({queryKey:getGetMemberDetailQueryKey(memberId)});
    },
    onError:(err:unknown)=>setMessage(serverError(err,'Could not save assessment. Please retry.')),
  });
  const readings=query.data?.items??[];
  const latest=readings[0];
  const oldest=readings[readings.length-1];
  const fmt=(v:number|null|undefined,unit='')=>v==null?'—':`${Number(v.toFixed(1))}${unit ? ' '+unit : ''}`;
  const points=readings.slice().reverse().filter(r=>r.weightKg!=null);
  const weights=points.map(r=>r.weightKg!);
  const min=weights.length?Math.min(...weights):0, max=weights.length?Math.max(...weights):1;
  const plotPoints=points.map((r,i)=>`${16+(points.length===1?0:i/(points.length-1)*500)},${108-(r.weightKg!-min)/(max-min||1)*84}`).join(' ');
  const w=Number(values.weightKg),h=Number(values.heightCm);
  const bmi=values.weightKg&&values.heightCm&&w>0&&h>0?(w/((h/100)**2)).toFixed(1):'—';
  function submit(e:FormEvent){
    e.preventDefault();setMessage('');
    const entries=Object.entries(values).filter(([,v])=>v.trim()!=='');
    if(!entries.length){setMessage('Enter at least one measurement.');return;}
    const data=Object.fromEntries(entries.map(([k,v])=>[k,Number(v)]));
    for(const [k,v] of entries){const n=Number(v);const maxVal=k==='heightCm'?300:k==='weightKg'?500:100;
      if(!Number.isFinite(n)||n<(k==='weightKg'||k==='heightCm'?0.001:0)||n>maxVal){setMessage('Check the entered measurement ranges.');return;}}
    create.mutate(data);
  }
  return <section className="op-fitness-section" data-testid="member-fitness-history">
    <div className="op-fitness-heading"><div><h3>Fitness progress</h3><p>Measurements and reassessments</p></div>
      <button type="button" className="op-button op-light" onClick={()=>{setAdding(v=>!v);setMessage('');}}>{adding?'Cancel':'Record assessment'}</button></div>
    {message&&<p className="op-fitness-message" role="status">{message}</p>}
    {adding&&<form className="op-fitness-form" onSubmit={submit}>
      <div className="op-fitness-fields">{assessmentFields.map(f=><label key={f.key}>{f.label} ({f.unit})
        <input type="number" step="any" min={f.key==='weightKg'||f.key==='heightCm'?'0.01':'0'}
          max={f.key==='weightKg'?'500':f.key==='heightCm'?'300':'100'} placeholder="Optional"
          value={values[f.key]} onChange={e=>setValues(p=>({...p,[f.key]:e.target.value}))}/>
      </label>)}<div className="op-fitness-bmi"><span>BMI</span><strong>{bmi}</strong><small>Auto-calculated</small></div></div>
      <div className="op-form-actions"><button type="submit" className="op-button op-primary" disabled={create.isPending}>{create.isPending?'Saving…':'Save assessment'}</button></div>
    </form>}
    {query.isLoading?<LoadingRows/>:query.isError?<p className="op-fitness-message">Could not load fitness history. <button type="button" onClick={()=>query.refetch()}>Retry</button></p>:
      !latest?<p className="op-muted">No fitness assessments yet. Record the first measurements above.</p>:<>
        <div className="op-fitness-kpis">{assessmentFields.map(f=><div key={f.key}><small>{f.label}</small><b>{fmt(latest[f.key],f.unit)}</b></div>)}<div><small>BMI</small><b>{fmt(latest.bmi)}</b></div></div>
        {latest.weightKg!=null&&oldest?.weightKg!=null&&readings.length>1&&<p className="op-fitness-delta">Weight change since first assessment: <strong>{fmt(latest.weightKg-oldest.weightKg,'kg')}</strong></p>}
        {points.length>1&&<div className="op-fitness-chart"><span>Weight trend (kg)</span><svg viewBox="0 0 532 124" role="img" aria-label="Weight progression over recorded assessments" preserveAspectRatio="none"><polyline points={plotPoints} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg></div>}
        <div className="op-fitness-history"><h4>Assessment history</h4><div className="op-fitness-entries">{readings.map(r=><div key={r.id}><time>{date(r.recordedAt)}</time><span>{fmt(r.weightKg,'kg')} · BMI {fmt(r.bmi)} · Body fat {fmt(r.bodyFatPercent,'%')}</span></div>)}</div></div>
      </>}
  </section>;
}

// MYGYM_UPGRADE_V1 — member-scoped, staff-confirmed manual top-up.
function MemberUpgradeForm({ current, memberId, plans, onSaved }: {
  current: { id:string; planName:string; monthlyPriceKes:number; expiresOn:string };
  memberId:string;
  plans: Array<{id:string;name:string;monthlyPriceKes:number;isActive:boolean;scheduleConfigured:boolean}>;
  onSaved:()=>Promise<unknown>;
}) {
  const [opened,setOpened]=useState(false);
  const [target,setTarget]=useState('');
  const [method,setMethod]=useState<'mpesa_manual'|'cash'|'bank_transfer'>('mpesa_manual');
  const [reference,setReference]=useState('');
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const available=plans.filter(p=>p.isActive&&p.scheduleConfigured&&p.monthlyPriceKes>current.monthlyPriceKes);
  const selected=available.find(p=>p.id===target);
  async function confirm(e:FormEvent){
    e.preventDefault(); if(!selected||reference.trim().length<3||saving)return;
    if(!window.confirm(`Upgrade ${current.planName} to ${selected.name} and record ${money(selected.monthlyPriceKes-current.monthlyPriceKes)} as a staff-confirmed payment?`))return;
    setSaving(true);setError('');setSuccess('');
    try {
      await customFetch(`/api/members/${memberId}/subscriptions/${current.id}/upgrade`,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({toPlanId:selected.id,method,reference:reference.trim()}),
      });
      setSuccess(`Upgrade recorded. Top-up: ${money(selected.monthlyPriceKes-current.monthlyPriceKes)}.`);
      setOpened(false);setTarget('');setReference('');
      await onSaved();
    }catch(err){setError(serverError(err,'Could not upgrade membership. Check the plan and payment reference.'));}
    finally{setSaving(false);}
  }
  return <div className="op-upgrade" aria-label="Upgrade membership">
    <div className="op-upgrade-header"><div><h4>Upgrade membership</h4><p>Keep the existing expiry date and record the price difference.</p></div><button type="button" className="op-button op-light" onClick={()=>{setOpened(!opened);setError('')}}>{opened?'Close':'Upgrade plan'}</button></div>
    {opened && (available.length===0?<p className="op-edit-subscription-muted">No higher-priced active plans with configured access hours. Activate the plan in Plans first.</p>:
    <form className="op-form" onSubmit={confirm}>
      <label>Upgrade to<select required value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose a higher-priced plan</option>{available.map(p=><option key={p.id} value={p.id}>{p.name} — {money(p.monthlyPriceKes)}</option>)}</select></label>
      {selected&&<div className="op-upgrade-quote"><span>Current: {money(current.monthlyPriceKes)}</span><span>New: {money(selected.monthlyPriceKes)}</span><strong>Top-up: {money(selected.monthlyPriceKes-current.monthlyPriceKes)}</strong><small>Expires {date(current.expiresOn)} — unchanged</small></div>}
      <label>Payment method<select value={method} onChange={e=>setMethod(e.target.value as typeof method)}><option value="mpesa_manual">Manual M-Pesa</option><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label>
      <label>{method==='mpesa_manual'?'M-Pesa transaction reference':method==='cash'?'Cash receipt number':'Bank reference'}<input required minLength={3} maxLength={80} value={reference} onChange={e=>setReference(e.target.value)} placeholder="Staff-recorded reference" /></label>
      <p className="op-edit-subscription-muted">Staff must confirm receipt. M-Pesa references are not automatically verified.</p>
      {error&&<p className="op-edit-subscription-error" role="alert">{error}</p>}
      <div className="op-form-actions"><button className="op-button op-primary" type="submit" disabled={saving||!selected||reference.trim().length<3}>{saving?'Processing…':'Confirm upgrade & top-up'}</button></div>
    </form>)}
    {success&&<p className="op-edit-subscription-success" role="status">{success}</p>}
  </div>;
}

// MYGYM_EDIT_MEMBER_SUBSCRIPTIONS_V1
// Existing subscriptions are immutable. A new term must not overlap one already present.
function MemberSubscriptionEditor({memberId}:{memberId:string}) {
  const client=useQueryClient();
  const [planId,setPlanId]=useState('');
  const [startsOn,setStartsOn]=useState(todayInNairobi);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const subscriptions=useListSubscriptions({memberId,page:1,pageSize:50});
  const plans=useListMembershipPlans();
  const create=useCreateSubscription();
  const entries=subscriptions.data?.items||[];
  const current=entries.find(s=>s.status==='active') || entries.find(s=>s.status==='scheduled');
  function submit(e:FormEvent){
    e.preventDefault();setError('');setSuccess('');
    if(!planId||!startsOn){setError('Select a plan and start date.');return;}
    create.mutate({memberId,data:{planId,startsOn}}, {
      onSuccess:async()=>{
        setPlanId('');setSuccess('Membership term created successfully.');
        await client.invalidateQueries({queryKey:getListSubscriptionsQueryKey()});
      },
      onError:(err:unknown)=>setError(serverError(err,'Could not create this membership term. Check the dates and try again.')),
    });
  }
  return <section className="op-edit-subscriptions" aria-label="Membership details">
    <div className="op-edit-subscriptions-heading"><h3>Membership details</h3><span>Subscriptions</span></div>
    {subscriptions.isLoading?<p className="op-edit-subscription-muted">Loading membership details…</p>:
      subscriptions.isError?<p className="op-edit-subscription-error">Could not load membership details. <button type="button" onClick={()=>subscriptions.refetch()}>Retry</button></p>:
      current?<div className="op-edit-subscription-current">
        <div><small>{current.status==='active'?'Current membership':'Upcoming membership'}</small><strong>{current.planName}</strong></div>
        <div><small>Price</small><strong>{money(current.monthlyPriceKes)}</strong></div>
        <div><small>Period</small><strong>{date(current.startsOn)} – {date(current.expiresOn)}</strong></div>
        <span className="op-edit-subscription-status">{current.status}</span>
      </div>:<p className="op-edit-subscription-muted">No active or upcoming membership.</p>}
    {entries.length>1&&<p className="op-edit-subscription-muted">{entries.length} membership terms on record. Full history is available under Subscriptions.</p>}
    {current && (current.status === 'active' || current.status === 'scheduled') && <MemberUpgradeForm current={current} memberId={memberId} plans={plans.data||[]} onSaved={async()=>{await Promise.all([subscriptions.refetch(),client.invalidateQueries({queryKey:getListSubscriptionsQueryKey()}),client.invalidateQueries({queryKey:getListPaymentsQueryKey()})]);}}/>}
    <form className="op-form op-edit-subscription-form" onSubmit={submit}>
      <h4>Start or renew membership</h4>
      <label>Membership plan<select value={planId} onChange={e=>setPlanId(e.target.value)} required disabled={plans.isLoading||create.isPending}>
        <option value="">Choose an active plan</option>
        {plans.data?.filter(p=>p.isActive).map(p=><option key={p.id} value={p.id}>{p.name} — {money(p.monthlyPriceKes)}</option>)}
      </select></label>
      <label>Membership starts on<input type="date" value={startsOn} onChange={e=>setStartsOn(e.target.value)} required disabled={create.isPending}/></label>
      <p className="op-edit-subscription-muted">Existing terms are preserved. New dates cannot overlap an existing subscription; payments remain separate.</p>
      {error&&<p className="op-edit-subscription-error" role="alert">{error}</p>}
      {success&&<p className="op-edit-subscription-success" role="status">{success}</p>}
      <div className="op-form-actions"><button className="op-button op-primary" type="submit" disabled={create.isPending||plans.isLoading||subscriptions.isLoading}>{create.isPending?'Saving…':'Save membership term'}</button></div>
    </form>
  </section>;
}

export function PlansPage() { return <StaffFrame active="membership-plans"><Plans /></StaffFrame>; }
function Plans() {
  const staff = useGetCurrentStaff(), client = useQueryClient(), [includeInactive, setIncludeInactive] = useState(false), [editing, setEditing] = useState<MembershipPlan | null | false>(false);
  const plans = useListMembershipPlans({ includeInactive: staff.data?.role === 'owner' && includeInactive });
  const create = useCreateMembershipPlan(), update = useUpdateMembershipPlan();
  const [name, setName] = useState(''), [price, setPrice] = useState(''), [active, setActive] = useState(true), [windows, setWindows] = useState<{weekday:number;startsAt:string;endsAt:string}[]>([]), [error, setError] = useState('');
  const owner = staff.data?.role === 'owner';
  function edit(plan?: MembershipPlan) { setEditing(plan || null); setName(plan?.name || ''); setPrice(plan ? String(plan.monthlyPriceKes) : ''); setActive(plan?.isActive ?? true); setWindows(plan?.accessWindows.map(({weekday,startsAt,endsAt}) => ({weekday,startsAt,endsAt})) || []); setError(''); }
  function save(e: FormEvent) { e.preventDefault(); setError(''); if (name.trim().length < 2 || Number(price) < 1 || Number(price) > 1000000) { setError('Add a plan name and a monthly price from KES 1 to KES 1,000,000.'); return; } if (active && windows.length === 0) { setError('Add at least one weekly access window before activating a plan.'); return; } if (new Set(windows.map((window) => window.weekday)).size !== windows.length) { setError('Choose only one access window for each weekday.'); return; } if (windows.some((window) => !window.startsAt || !window.endsAt || window.startsAt >= window.endsAt)) { setError('Each access window must end after it starts.'); return; }
    const data: MembershipPlanInput = { name: name.trim(), monthlyPriceKes: Number(price), isActive: active, accessWindows: windows }; const opts = { onSuccess: async () => { await client.invalidateQueries({ queryKey: getListMembershipPlansQueryKey() }); setEditing(false); }, onError: (error: unknown) => setError(serverError(error, 'Plan could not be saved. Check its access windows and try again.')) };
    if (editing) update.mutate({ planId: editing.id, data }, opts); else create.mutate({ data }, opts);
  }
  const editForm = editing !== false;
  return <><Heading eyebrow="ACCESS & PRICING" title="Membership plans" detail={owner ? 'Set clear monthly prices and the hours each plan can access the gym.' : 'Review currently active membership options.'} action={owner && <button className="op-button op-primary" onClick={() => edit()} data-testid="button-create-plan"><Plus size={16} /> New plan</button>} />
    {owner && <label className="op-toggle"><input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} data-testid="toggle-inactive-plans" /> Include inactive plans</label>}
    {plans.isLoading ? <LoadingRows /> : plans.error ? <Notice error>Plans could not be loaded. <button onClick={() => plans.refetch()} data-testid="button-retry-plans">Try again</button></Notice> : !plans.data?.length ? <div className="op-empty op-panel"><Dumbbell size={25} /><b>No plans are available</b><p>{owner ? 'Create a plan and set the weekly hours members may use it.' : 'Ask the gym owner to publish an active plan.'}</p></div> : <div className="op-plan-list">{plans.data.filter((p) => owner || p.isActive).map((plan) => <article className="op-plan-card" key={plan.id} data-testid={`card-plan-${plan.id}`}><div className="op-plan-top"><span className="op-plan-symbol"><Dumbbell size={18} /></span><div className="op-plan-title"><h2>{plan.name}</h2><Status value={plan.isActive ? 'active' : 'inactive'} /></div><strong>{money(plan.monthlyPriceKes)}<small> / month</small></strong>{owner && <button className="op-icon-button" aria-label={`Edit ${plan.name}`} onClick={() => edit(plan)} data-testid={`button-edit-plan-${plan.id}`}><Pencil size={15} /></button>}</div><div className="op-access-window">{plan.scheduleConfigured ? plan.accessWindows.map((w) => <span key={w.id}>{weekdays[w.weekday]} <b>{w.startsAt}–{w.endsAt}</b></span>) : <span className="op-muted">No access schedule configured</span>}</div></article>)}</div>}
    {editForm && owner && <div className="op-overlay"><section className="op-dialog op-wide-dialog"><button className="op-close" onClick={() => setEditing(false)} aria-label="Close plan form" data-testid="button-close-plan-form"><X size={18} /></button><div className="op-modal-kicker">PLAN SETUP</div><h2>{editing ? 'Edit membership plan' : 'Create membership plan'}</h2><form className="op-form" onSubmit={save}><div className="op-two-fields"><label>Plan name<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} data-testid="input-plan-name" /></label><label>Monthly price (KES)<input type="number" min="1" max="1000000" value={price} onChange={(e) => setPrice(e.target.value)} required data-testid="input-plan-price" /></label></div><label className="op-check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} data-testid="toggle-plan-active" /> Active and available to staff</label><div className="op-window-heading"><div><b>Weekly access windows</b><small>Times use your gym’s local time.</small></div><button type="button" className="op-button op-light" onClick={() => setWindows([...windows, {weekday:0, startsAt:'06:00', endsAt:'21:00'}])} data-testid="button-add-access-window"><Plus size={15} /> Add hours</button></div>{windows.map((w, i) => <div className="op-window-row" key={`${i}-${w.weekday}`}><select value={w.weekday} onChange={(e) => setWindows(windows.map((x,j) => j===i ? {...x,weekday:Number(e.target.value)} : x))} data-testid={`select-window-day-${i}`}>{weekdays.map((day,n)=><option value={n} key={day}>{day}</option>)}</select><input type="time" value={w.startsAt} onChange={(e)=>setWindows(windows.map((x,j)=>j===i?{...x,startsAt:e.target.value}:x))} aria-label={`Start time ${i+1}`} data-testid={`input-window-start-${i}`} /><span>to</span><input type="time" value={w.endsAt} onChange={(e)=>setWindows(windows.map((x,j)=>j===i?{...x,endsAt:e.target.value}:x))} aria-label={`End time ${i+1}`} data-testid={`input-window-end-${i}`} /><button type="button" className="op-icon-button" onClick={()=>setWindows(windows.filter((_,j)=>j!==i))} aria-label="Remove access hours" data-testid={`button-remove-window-${i}`}><X size={15}/></button></div>)}{error && <Notice error>{error}</Notice>}<div className="op-form-actions"><button type="button" className="op-button op-light" onClick={()=>setEditing(false)} data-testid="button-cancel-plan">Cancel</button><button className="op-button op-primary" disabled={create.isPending||update.isPending} data-testid="button-save-plan">{create.isPending||update.isPending?'Saving…':'Save plan'}</button></div></form></section></div>}
  </>;
}

export function SubscriptionsPage() { return <StaffFrame active="subscriptions"><Subscriptions /></StaffFrame>; }
function Subscriptions() {
  const client=useQueryClient(), [status,setStatus]=useState(''), [page,setPage]=useState(1), [show,setShow]=useState(false), [memberId,setMemberId]=useState(''), [planId,setPlanId]=useState(''), [start,setStart]=useState(todayInNairobi), [error,setError]=useState('');
  const params={status:status as never || undefined,page,pageSize:10}, query=useListSubscriptions(params), members=useListMembers({page:1,pageSize:100}), plans=useListMembershipPlans(), create=useCreateSubscription();
  function submit(e:FormEvent){e.preventDefault();setError('');if(!memberId||!planId){setError('Choose a member and an active plan.');return;}if(!start){setError('Choose a start date.');return;}create.mutate({memberId,data:{planId,startsOn:start}},{onSuccess:async()=>{await client.invalidateQueries({queryKey:getListSubscriptionsQueryKey()});setShow(false);},onError:(error:unknown)=>setError(serverError(error,'Subscription could not be started. Check the member and plan status.'))});}
  return <><Heading eyebrow="MEMBERSHIPS" title="Subscriptions" detail="Start a fresh one-calendar-month term or renew an existing member." action={<button className="op-button op-primary" onClick={()=>setShow(true)} data-testid="button-start-subscription"><Plus size={16}/> Start or renew</button>}/><div className="op-filter-row"><label>Status <select value={status} onChange={(e)=>{setStatus(e.target.value);setPage(1);}} data-testid="select-subscription-status"><option value="">All statuses</option>{['active','scheduled','expired','cancelled'].map(s=><option key={s}>{s}</option>)}</select></label></div>
    <section className="op-panel">{query.isLoading?<LoadingRows/>:query.error?<Notice error>Subscriptions could not be loaded. <button onClick={()=>query.refetch()} data-testid="button-retry-subscriptions">Try again</button></Notice>:!query.data?.items.length?<div className="op-empty"><CreditCard size={25}/><b>No subscriptions found</b><p>Start a member’s plan to keep their access dates and price on record.</p></div>:<div className="op-table-wrap"><table className="op-table"><thead><tr><th>Member</th><th>Plan</th><th>Term</th><th>Price</th><th>Status</th></tr></thead><tbody>{query.data.items.map(s=><tr key={s.id} data-testid={`row-subscription-${s.id}`}><td><b>{s.memberName}</b><small className="op-cell-sub">{s.memberNumber}</small></td><td>{s.planName}</td><td>{date(s.startsOn)} – {date(s.expiresOn)}</td><td>{money(s.monthlyPriceKes)}</td><td><Status value={s.status}/></td></tr>)}</tbody></table></div>}<Pagination page={page} total={query.data?.total||0} setPage={setPage} testId="subscriptions"/></section>
    {show&&<div className="op-overlay"><section className="op-dialog"><button className="op-close" onClick={()=>setShow(false)} aria-label="Close subscription form" data-testid="button-close-subscription"><X size={18}/></button><div className="op-modal-kicker">ONE CALENDAR MONTH</div><h2>Start or renew a plan</h2><p>Choose the member, active plan and first day. Expiry is calculated by the membership service.</p><form className="op-form" onSubmit={submit}><label>Member<select value={memberId} onChange={e=>setMemberId(e.target.value)} required data-testid="select-subscription-member"><option value="">Choose a member</option>{members.data?.items.map(m=><option value={m.id} key={m.id}>{m.fullName} · {m.memberNumber}</option>)}</select></label><label>Active plan<select value={planId} onChange={e=>setPlanId(e.target.value)} required data-testid="select-subscription-plan"><option value="">Choose a plan</option>{plans.data?.filter(p=>p.isActive).map(p=><option value={p.id} key={p.id}>{p.name} · {money(p.monthlyPriceKes)}</option>)}</select></label><label>Starts on<input type="date" value={start} onChange={e=>setStart(e.target.value)} required data-testid="input-subscription-start"/></label>{error&&<Notice error>{error}</Notice>}<div className="op-form-actions"><button type="button" className="op-button op-light" onClick={()=>setShow(false)} data-testid="button-cancel-subscription">Cancel</button><button className="op-button op-primary" disabled={create.isPending} data-testid="button-save-subscription">{create.isPending?'Saving…':'Save subscription'}</button></div></form></section></div>}</>;
}

function Pagination({page,total,setPage,testId}:{page:number;total:number;setPage:(p:number)=>void;testId:string}){return <div className="op-pagination"><span>Page {page} of {Math.max(1,Math.ceil(total/10))}</span><div><button disabled={page<=1} onClick={()=>setPage(page-1)} data-testid={`button-${testId}-previous`}><ChevronLeft size={16}/> Previous</button><button disabled={page>=Math.ceil(total/10)} onClick={()=>setPage(page+1)} data-testid={`button-${testId}-next`}>Next <ChevronRight size={16}/></button></div></div>}

export function PaymentsPage(){return <StaffFrame active="payments"><Payments/></StaffFrame>}
function Payments(){
  const client=useQueryClient(),[status,setStatus]=useState(''),[page,setPage]=useState(1),[show,setShow]=useState(false),[voiding,setVoiding]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState('');
  const query=useListPayments({status:status as never||undefined,page,pageSize:10}), members=useListMembers({page:1,pageSize:100}), record=useRecordPayment(), voidMutation=useVoidPayment();
  const [member,setMember]=useState(''),[amount,setAmount]=useState(''),[method,setMethod]=useState<PaymentMethod>('cash'),[reference,setReference]=useState(''),[paidAt,setPaidAt]=useState('');
  function submit(e:FormEvent){e.preventDefault();setError('');if(!member||Number(amount)<1||Number(amount)>1000000){setError('Select a member and enter an amount from KES 1 to KES 1,000,000.');return;}if(method==='mpesa_manual'&&!reference.trim()){setError('Enter the M-Pesa transaction reference.');return;}record.mutate({data:{memberId:member,amountKes:Number(amount),method,reference:reference.trim()||null,paidAt:paidAt||null}},{onSuccess:async()=>{await client.invalidateQueries({queryKey:getListPaymentsQueryKey()});setShow(false);setAmount('');setReference('');},onError:(error:unknown)=>setError(serverError(error,'Payment could not be recorded. Confirm the details and try again.'))});}
  function confirmVoid(){if(reason.trim().length<5){setError('Enter a void reason of at least 5 characters.');return;}voidMutation.mutate({paymentId:voiding,data:{reason:reason.trim()}},{onSuccess:async()=>{await client.invalidateQueries({queryKey:getListPaymentsQueryKey()});setVoiding('');setReason('');setError('');},onError:(error:unknown)=>setError(serverError(error,'Payment could not be voided. It may already have changed.'))});}
  return <><Heading eyebrow="CASHIER DESK" title="Payments" detail="Record staff-received payments and keep a clear audit of every entry." action={<button className="op-button op-primary" onClick={()=>{setError('');setShow(true)}} data-testid="button-record-payment"><Plus size={16}/> Record payment</button>}/><Notice>Manual M-Pesa references are staff-entered and are not verified by Safaricom.</Notice><div className="op-filter-row"><label>Status <select value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}} data-testid="select-payment-status"><option value="">All statuses</option><option value="recorded">Recorded</option><option value="voided">Voided</option></select></label></div>
  <section className="op-panel">{query.isLoading?<LoadingRows/>:query.error?<Notice error>Payments could not be loaded. <button onClick={()=>query.refetch()} data-testid="button-retry-payments">Try again</button></Notice>:!query.data?.items.length?<div className="op-empty"><Wallet size={25}/><b>No payment records</b><p>Staff-entered cash, bank and manual M-Pesa entries will appear here.</p></div>:<div className="op-table-wrap"><table className="op-table"><thead><tr><th>Member</th><th>Amount</th><th>Method / reference</th><th>Paid</th><th>Status</th><th/></tr></thead><tbody>{query.data.items.map(p=><tr key={p.id} data-testid={`row-payment-${p.id}`}><td><b>{p.memberName}</b><small className="op-cell-sub">{p.memberNumber} · recorded by {p.recordedByName}</small></td><td><b>{money(p.amountKes)}</b></td><td>{p.method.replaceAll('_',' ')}<small className="op-cell-sub">{p.reference||'No reference'} · {p.verificationStatus.replaceAll('_',' ')}</small></td><td>{time(p.paidAt)}</td><td><Status value={p.status}/></td><td>{p.status==='recorded'&&<button className="op-text-button danger-text" onClick={()=>{setVoiding(p.id);setError('')}} data-testid={`button-void-payment-${p.id}`}>Void</button>}</td></tr>)}</tbody></table></div>}<Pagination page={page} total={query.data?.total||0} setPage={setPage} testId="payments"/></section>
  {show&&<div className="op-overlay"><section className="op-dialog"><button className="op-close" onClick={()=>setShow(false)} aria-label="Close payment form" data-testid="button-close-payment"><X size={18}/></button><div className="op-modal-kicker">STAFF-RECORDED</div><h2>Record a payment</h2><form className="op-form" onSubmit={submit}><label>Member<select value={member} onChange={e=>setMember(e.target.value)} required data-testid="select-payment-member"><option value="">Choose a member</option>{members.data?.items.map(m=><option key={m.id} value={m.id}>{m.fullName} · {m.memberNumber}</option>)}</select></label><label>Amount (KES)<input type="number" min="1" max="1000000" value={amount} onChange={e=>setAmount(e.target.value)} required data-testid="input-payment-amount"/></label><label>Payment method<select value={method} onChange={e=>setMethod(e.target.value as PaymentMethod)} data-testid="select-payment-method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="mpesa_manual">Manual M-Pesa</option></select></label><label>Reference <span className="op-optional">Optional</span><input value={reference} onChange={e=>setReference(e.target.value)} maxLength={80} data-testid="input-payment-reference"/></label><label>Paid at <span className="op-optional">Optional</span><input type="datetime-local" value={paidAt} onChange={e=>setPaidAt(e.target.value)} data-testid="input-payment-date"/></label>{method==='mpesa_manual'&&<Notice>Manual M-Pesa references are not verified by Safaricom.</Notice>}{error&&<Notice error>{error}</Notice>}<div className="op-form-actions"><button type="button" className="op-button op-light" onClick={()=>setShow(false)} data-testid="button-cancel-payment">Cancel</button><button className="op-button op-primary" disabled={record.isPending} data-testid="button-save-payment">{record.isPending?'Recording…':'Record payment'}</button></div></form></section></div>}
  {voiding&&<div className="op-overlay"><section className="op-dialog"><button className="op-close" onClick={()=>setVoiding('')} aria-label="Close void form" data-testid="button-close-void"><X size={18}/></button><div className="op-modal-kicker">CONFIRM ACTION</div><h2>Void this payment?</h2><p>This keeps the audit record and marks it as void. Add a clear reason.</p><label className="op-standalone-label">Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={5} maxLength={500} rows={4} data-testid="input-void-reason"/></label>{error&&<Notice error>{error}</Notice>}<div className="op-form-actions"><button className="op-button op-light" onClick={()=>setVoiding('')} data-testid="button-cancel-void">Keep payment</button><button className="op-button op-danger" onClick={confirmVoid} disabled={voidMutation.isPending} data-testid="button-confirm-void">{voidMutation.isPending?'Voiding…':'Confirm void'}</button></div></section></div>}</>;
}

export function AttendancePage(){return <StaffFrame active="attendance"><Attendance/></StaffFrame>}
function Attendance(){
  const client=useQueryClient(),[method,setMethod]=useState<'manual'|'qr'>('manual'),[search,setSearch]=useState(''),[review,setReview]=useState<AttendanceReview|null>(null),[error,setError]=useState(''),[overrideReason,setOverrideReason]=useState(''),[showOverride,setShowOverride]=useState(false);
  const members=useListMembers({search:search||undefined,page:1,pageSize:20}), checkIns=useListCheckIns({page:1,pageSize:20}), lookup=useLookupAttendance(), confirm=useConfirmCheckIn(), override=useOverrideCheckIn();
  const videoRef=useRef<HTMLVideoElement>(null);
  function runLookup(payload:{memberId?:string|null;qrToken?:string|null}){setError('');setReview(null);lookup.mutate({data:payload},{onSuccess:r=>setReview(r),onError:(error:unknown)=>setError(serverError(error,'No matching member was found. Check the number or scan again.'))});}
  useEffect(()=>{if(method!=='qr')return;let active=true;let controls:{stop:()=>void}|undefined;const reader=new BrowserMultiFormatReader();reader.decodeFromVideoDevice(undefined,videoRef.current!, (result)=>{if(result&&active){controls?.stop();runLookup({qrToken:result.getText()});}}).then(c=>{controls=c;if(!active)c.stop();}).catch(()=>setError('Camera could not start. Allow camera access or use manual member search.'));return()=>{active=false;controls?.stop();};},[method]);
  function checkIn(){if(!review)return;confirm.mutate({data:{memberId:review.member.id,confirmed:true,source:method}},{onSuccess:async()=>{setReview(null);await client.invalidateQueries({queryKey:getListCheckInsQueryKey()});},onError:(error:unknown)=>setError(serverError(error,'Check-in was not completed. Review the member and try again.'))});}
  function approve(){if(!review||overrideReason.trim().length<5){setError('Enter a reason of at least 5 characters.');return;}override.mutate({data:{memberId:review.member.id,confirmed:true,source:method,reason:overrideReason.trim()}},{onSuccess:async()=>{setReview(null);setShowOverride(false);setOverrideReason('');await client.invalidateQueries({queryKey:getListCheckInsQueryKey()});},onError:(error:unknown)=>setError(serverError(error,'This restriction could not be approved. Duplicate check-ins cannot be overridden.'))});}
  const allowedRestrictions=review?.restrictions.filter(r=>r.overrideAllowed&&r.code!=='duplicate')||[];
  return <><Heading eyebrow="FRONT DESK" title="Attendance" detail="Review access first. A separate confirmation records every check-in."/><div className="op-attendance-grid"><section className="op-panel op-scan-panel"><div className="op-mode-tabs"><button className={method==='manual'?'selected':''} onClick={()=>{setMethod('manual');setError('')}} data-testid="button-manual-lookup"><Search size={15}/> Find member</button><button className={method==='qr'?'selected':''} onClick={()=>{setMethod('qr');setError('')}} data-testid="button-start-qr-scan"><QrCode size={15}/> Scan QR</button></div>
    {method==='manual'?<><label className="op-search attendance-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search member name or number" data-testid="input-attendance-search"/></label>{search&&<div className="op-member-results">{members.data?.items.map(m=><button key={m.id} onClick={()=>runLookup({memberId:m.id})} data-testid={`button-lookup-member-${m.id}`}><span className="op-initials">{m.initials}</span><span><b>{m.fullName}</b><small>{m.memberNumber} · {m.phone}</small></span><ArrowRight size={15}/></button>)}</div>}<p className="op-muted op-small">Choose the correct member to review their current access.</p></>:<div className="op-camera-area"><video ref={videoRef} muted playsInline data-testid="video-qr-camera"/><div className="camera-outline"><span/></div><p>Point the camera at the member’s QR card.</p><button className="op-text-button" onClick={()=>setMethod('manual')} data-testid="button-stop-qr-scan">Stop camera and search manually</button></div>}
    {error&&<Notice error>{error}</Notice>}{review&&<div className="op-review" data-testid="attendance-review"><div className="op-review-head"><span className={`op-review-icon ${review.canCheckIn?'permitted':'restricted'}`}>{review.canCheckIn?<Check size={18}/>:<CircleAlert size={18}/>}</span><div><small>ACCESS REVIEW · {time(review.checkedAt)}</small><h2>{review.member.fullName}</h2><p>{review.member.memberNumber} · {review.member.phone}</p></div></div><div className="op-review-plan"><span>Current plan</span><b>{review.plan?.name||'No active plan'}</b><small>{review.subscription?`${date(review.subscription.startsOn)} – ${date(review.subscription.expiresOn)}`:'No active subscription'}</small></div>{review.restrictions.length>0&&<div className="op-restrictions">{review.restrictions.map((r,i)=><div key={`${r.code}-${i}`}><CircleAlert size={15}/><span><b>{r.message}</b><small>{r.code==='duplicate'?'Duplicate check-in: cannot be overridden':r.overrideAllowed?'Staff approval may be permitted':'Staff approval is not available'}</small></span></div>)}</div>}{review.duplicateCheckInAt&&<Notice error>Duplicate check-in recorded at {time(review.duplicateCheckInAt)}. No override is available.</Notice>}{review.canCheckIn?<button className="op-button op-primary op-full" onClick={checkIn} disabled={confirm.isPending} data-testid="button-confirm-check-in">{confirm.isPending?'Recording check-in…':'Confirm check-in'}</button>:allowedRestrictions.length>0&&!review.duplicateCheckInAt?<>{!showOverride?<button className="op-button op-light op-full" onClick={()=>setShowOverride(true)} data-testid="button-request-override">Approve permitted restriction</button>:<div className="op-override-form"><label>Reason for approval<textarea value={overrideReason} onChange={e=>setOverrideReason(e.target.value)} minLength={5} maxLength={500} rows={3} data-testid="input-override-reason"/></label><div className="op-inline-actions"><button className="op-button op-light" onClick={()=>setShowOverride(false)} data-testid="button-cancel-override">Cancel</button><button className="op-button op-primary" onClick={approve} disabled={override.isPending} data-testid="button-confirm-override">{override.isPending?'Approving…':'Confirm approval'}</button></div></div>}</>:<Notice error>Access is restricted. This restriction cannot be overridden.</Notice>}</div>}
    </section><section className="op-panel op-history"><div className="op-panel-title"><div><span className="op-eyebrow">TODAY AT THE DOOR</span><h2>Attendance history</h2></div><Clock3 size={18}/></div>{checkIns.isLoading?<LoadingRows/>:checkIns.error?<Notice error>Attendance history could not be loaded. <button onClick={()=>checkIns.refetch()} data-testid="button-retry-checkins">Retry</button></Notice>:!checkIns.data?.items.length?<div className="op-empty"><Clock3 size={24}/><b>No check-ins yet</b><p>Completed check-ins appear here.</p></div>:<div className="op-checkin-list">{checkIns.data.items.map(c=><div className="op-checkin-row" key={c.id} data-testid={`row-checkin-${c.id}`}><span className="op-initials">{c.memberName.split(' ').map(x=>x[0]).slice(0,2).join('').toUpperCase()}</span><span className="op-checkin-copy"><b>{c.memberName}</b><small>{c.memberNumber} · {c.source.toUpperCase()} · {c.staffName}</small>{c.wasOverridden&&<small className="op-override-tag">Approved: {c.overrideReason}</small>}</span><time>{time(c.checkedInAt)}</time></div>)}</div>}</section></div></>;
}
