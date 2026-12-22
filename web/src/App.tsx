import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from './lib/session';
import { Shell } from './components/Shell';
import { Loading } from './components/ui';
import { AcceptInvite, Forgot, Login, Reset, Signup } from './pages/Auth';
import { Agency, AppLink, Dashboard, Launchpad, MobileApp } from './pages/Home';
import { BulkHistory, Companies, ContactDetail, Contacts, RestoreContacts, Tasks } from './pages/Contacts';
import { ConversationAnalytics, Conversations, ManualActions, Snippets, TriggerLinks } from './pages/Conversations';
import { AppointmentList, CalendarSettings, CalendarView, Forecast, Opportunities, Pipelines } from './pages/Sales';
import { Coupons, Documents, Estimates, InvoiceEditor, Invoices, PaymentSettings, Products, Subscriptions, Transactions } from './pages/Payments';
import { Affiliates, BrandBoards, ContentAI, EmailEditor, Emails, MarketingSnippets, MarketingTriggerLinks, SocialPlanner } from './pages/Marketing';
import { WorkflowBuilder, Workflows } from './pages/Automation';
import { Blogs, ChatWidget, FormBuilder, Forms, Funnels, QrCodes, Quizzes, Redirects, SiteEditor, Surveys, Websites } from './pages/Sites';
import { Agents, AgentReport, AiContent, AiUsage, AppointmentReport, Attribution, CallReport, Communities, CourseDetail, Courses, KnowledgeBase, Media, Portal, ReputationOverview, RevenueReport, ReviewRequests, ReviewWidgets, Reviews } from './pages/Growth';
import { AuditLogs, BrandLink, BusinessProfile, BusinessViewSettings, CalendarsLink, CustomFields, CustomValues, Domains, IntegrationShortcut, Integrations, MenuLinks, MyProfile, PhoneNumbers, PipelinesLink, SettingsLayout, TagsSettings, Team, Webhooks } from './pages/Settings';

export function App() {
  const { me, loading } = useSession();
  if (loading) return <Loading />;
  if (!me) {
    return (
      <Routes>
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/reset" element={<Reset />} />
        <Route path="/invite/:token" element={<AcceptInvite />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/login" element={<Navigate to="/dashboard" replace />} />
        <Route path="/signup" element={<Navigate to="/launchpad" replace />} />
        <Route path="/invite/:token" element={<AcceptInvite />} />
        <Route path="/launchpad" element={<Launchpad />} />
        <Route path="/dashboard" element={<Dashboard />} />

        <Route path="/conversations" element={<Conversations />} />
        <Route path="/conversations/manual-actions" element={<ManualActions />} />
        <Route path="/conversations/snippets" element={<Snippets />} />
        <Route path="/conversations/trigger-links" element={<TriggerLinks />} />
        <Route path="/conversations/analytics" element={<ConversationAnalytics />} />

        <Route path="/calendars" element={<CalendarView />} />
        <Route path="/calendars/list" element={<AppointmentList />} />
        <Route path="/calendars/settings" element={<CalendarSettings />} />

        <Route path="/contacts" element={<Contacts />} />
        <Route path="/contacts/bulk" element={<BulkHistory />} />
        <Route path="/contacts/tasks" element={<Tasks />} />
        <Route path="/contacts/companies" element={<Companies />} />
        <Route path="/contacts/restore" element={<RestoreContacts />} />
        <Route path="/contacts/:id" element={<ContactDetail />} />

        <Route path="/opportunities" element={<Opportunities />} />
        <Route path="/opportunities/forecast" element={<Forecast />} />
        <Route path="/opportunities/pipelines" element={<Pipelines />} />

        <Route path="/payments" element={<Invoices />} />
        <Route path="/payments/estimates" element={<Estimates />} />
        <Route path="/payments/subscriptions" element={<Subscriptions />} />
        <Route path="/payments/documents" element={<Documents />} />
        <Route path="/payments/transactions" element={<Transactions />} />
        <Route path="/payments/products" element={<Products />} />
        <Route path="/payments/coupons" element={<Coupons />} />
        <Route path="/payments/settings" element={<PaymentSettings />} />
        <Route path="/payments/new" element={<InvoiceEditor />} />
        <Route path="/payments/:id" element={<InvoiceEditor />} />

        <Route path="/ai" element={<Agents />} />
        <Route path="/ai/knowledge" element={<KnowledgeBase />} />
        <Route path="/ai/content" element={<AiContent />} />
        <Route path="/ai/usage" element={<AiUsage />} />

        <Route path="/marketing" element={<SocialPlanner />} />
        <Route path="/marketing/emails" element={<Emails />} />
        <Route path="/marketing/emails/:id" element={<EmailEditor />} />
        <Route path="/marketing/snippets" element={<MarketingSnippets />} />
        <Route path="/marketing/trigger-links" element={<MarketingTriggerLinks />} />
        <Route path="/marketing/affiliates" element={<Affiliates />} />
        <Route path="/marketing/brand-boards" element={<BrandBoards />} />
        <Route path="/marketing/content-ai" element={<ContentAI />} />

        <Route path="/automation" element={<Workflows />} />
        <Route path="/automation/:id" element={<WorkflowBuilder />} />

        <Route path="/sites" element={<Funnels />} />
        <Route path="/sites/websites" element={<Websites />} />
        <Route path="/sites/edit/:id" element={<SiteEditor />} />
        <Route path="/sites/forms" element={<Forms />} />
        <Route path="/sites/surveys" element={<Surveys />} />
        <Route path="/sites/quizzes" element={<Quizzes />} />
        <Route path="/sites/forms/:id" element={<FormBuilder />} />
        <Route path="/sites/blogs" element={<Blogs />} />
        <Route path="/sites/chat-widget" element={<ChatWidget />} />
        <Route path="/sites/qr-codes" element={<QrCodes />} />
        <Route path="/sites/redirects" element={<Redirects />} />

        <Route path="/memberships" element={<Portal />} />
        <Route path="/memberships/courses" element={<Courses />} />
        <Route path="/memberships/courses/:id" element={<CourseDetail />} />
        <Route path="/memberships/communities" element={<Communities />} />

        <Route path="/media" element={<Media />} />

        <Route path="/reputation" element={<ReputationOverview />} />
        <Route path="/reputation/requests" element={<ReviewRequests />} />
        <Route path="/reputation/reviews" element={<Reviews />} />
        <Route path="/reputation/widgets" element={<ReviewWidgets />} />

        <Route path="/reporting" element={<Attribution />} />
        <Route path="/reporting/appointments" element={<AppointmentReport />} />
        <Route path="/reporting/calls" element={<CallReport />} />
        <Route path="/reporting/agents" element={<AgentReport />} />
        <Route path="/reporting/revenue" element={<RevenueReport />} />

        <Route path="/mobile" element={<MobileApp />} />
        <Route path="/app-link/:id" element={<AppLink />} />
        <Route path="/agency" element={<Agency />} />

        <Route path="/settings" element={<SettingsLayout />}>
          <Route index element={<Navigate to="business" replace />} />
          <Route path="business" element={<BusinessProfile />} />
          <Route path="profile" element={<MyProfile />} />
          <Route path="team" element={<Team />} />
          <Route path="pipelines" element={<PipelinesLink />} />
          <Route path="calendars" element={<CalendarsLink />} />
          <Route path="email" element={<IntegrationShortcut kind="email" title="Email services" text="Send email from your own domain. Until a provider is connected, emails are recorded in TeamSight's outbound log." />} />
          <Route path="phone" element={<PhoneNumbers />} />
          <Route path="whatsapp" element={<IntegrationShortcut kind="whatsapp" title="WhatsApp" text="Connect a WhatsApp Business (Cloud API) number to send and receive WhatsApp messages in Conversations." />} />
          <Route path="custom-fields" element={<CustomFields />} />
          <Route path="custom-values" element={<CustomValues />} />
          <Route path="tags" element={<TagsSettings />} />
          <Route path="domains" element={<Domains />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="businessview" element={<BusinessViewSettings />} />
          <Route path="menu-links" element={<MenuLinks />} />
          <Route path="webhooks" element={<Webhooks />} />
          <Route path="audit" element={<AuditLogs />} />
          <Route path="brand" element={<BrandLink />} />
        </Route>
        <Route path="*" element={<div className="empty">This page does not exist. <a href="/dashboard">Go to the dashboard</a></div>} />
      </Routes>
    </Shell>
  );
}
