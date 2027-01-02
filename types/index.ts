export type UserRole = "SUPER_ADMIN" | "ADMIN" | "EMPLOYEE";

export type TaskPriority = "LOW" | "MEDIUM" | "HIGH";

export type TaskStatus =
  | "PENDING"
  | "NOTICED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "ISSUE"
  | "DELAYED"
  | "CANCELLED";

/**
 * Client-delivery workflow stage shown on the admin "Today" view — walks a
 * task through the studio's checklist, separate from TaskStatus above.
 */
export type TaskStage =
  | "CHECKLIST"
  | "WIP"
  | "WAITING_FOR_APPROVAL"
  | "CHANGES_TO_BE_MADE"
  | "SENT_TO_CLIENT"
  | "FINALIZED"
  | "CLOSED";

export interface IUser {
  _id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  employeeId?: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  department?: string;
  designation?: string;
  joiningDate?: string;
  endDate?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  availabilityStatus: "ACTIVE" | "ON_LEAVE" | "INACTIVE";
  availability:
  | "AVAILABLE"
  | "ON_LEAVE"
  | "WFH"
  | "HALF_DAY"
  | "INACTIVE";
  leaveFrom?: Date;
  leaveTo?: Date;
  leaveReason?: string;
  phone?: string;
  whatsappOptIn: boolean;
  lastLoginAt?: Date | string;
}

export interface SafeUser {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  employeeId?: string;
  email: string;
  role: UserRole;
  department?: string;
  designation?: string;
  joiningDate?: string;
  endDate?: string;
  isActive: boolean;
  availabilityStatus: "ACTIVE" | "ON_LEAVE" | "INACTIVE";
  lastLoginAt?: Date | string;
}

export interface ILoginActivity {
  _id: string;
  user: string;
  userName: string;
  userEmail: string;
  userRole: UserRole;
  employeeId?: string;
  department?: string;
  loginAt: string | Date;
  ipAddress: string;
  userAgent: string;
  browser: string;
  os: string;
  device: "desktop" | "mobile" | "tablet" | "unknown";
  status: "SUCCESS";
  createdAt?: string;
  updatedAt?: string;
}

export interface ITaskTimelineEntry {
  timestamp: string;
  author: string;
  authorName: string;
  action: string;
  note?: string;
}

export interface IDelaySubmission {
  reason: string;
  expectedCompletionDate: string;
  submittedAt: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedBy?: string;
  reviewedAt?: string;
}

/**
 * A task update (progress/status change) submitted by the assignee that is
 * awaiting sign-off from an admin before it's applied to the task. Only one
 * can be pending on a task at a time — submitting a new one while one is
 * already pending is rejected by the service layer.
 */
export interface IPendingTaskUpdate {
  status?: TaskStatus;
  progressPercent?: number;
  workDone?: string;
  comment?: string;
  issueDescription?: string;
  timeSpentMinutes?: number;
  estimatedCompletionDate?: string;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED";
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
}

export interface ITask {
  _id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  department: string;
  assignedTo: string;
  createdBy: string;
  startDate: string;
  deadline: string;
  estimatedHours?: number;
  status: TaskStatus;
  stage: TaskStage;
  completionPercent: number;
  remarks?: string;
  currentIssue?: string;
  /** Drive/content link attached to the checklist stage (e.g. once Sent to Client). */
  stageLink?: string;
  stageLinks?: string[];
  /** Free-form note attached to the checklist stage (e.g. what changes were asked for). */
  stageNote?: string;
  timeSpentMinutes: number;
  delaySubmission?: IDelaySubmission;
  pendingUpdate?: IPendingTaskUpdate;
  timeline: ITaskTimelineEntry[];
  estimatedCompletionDate?: string;
  lastUpdatedBy?: string;
  lastUpdatedAt?: string;
  shootLogId?: string;
  shootAssignmentId?: string;
  shootLog?: {
    id: string;
    shootTitle: string;
    startAt: string;
    endAt: string;
    shootDateKey: string;
    location?: string;
    cancelledAt?: string;
  };
  shootAssignment?: {
    id: string;
    roleNote?: string;
    dopCategory?: {
      id: string;
      name: string;
      code: string;
    };
  };
  createdAt: string;
  updatedAt: string;
}

export interface ITransferRequest {
  _id: string;
  task: string;
  requestedBy: string;
  requestedByName: string;
  requestedByRole: UserRole;
  transferTo: string;
  transferToName: string;
  reason: string;
  requestedAt: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  approvedBy?: string;
  approvedByName?: string;
  approvedDate?: string;
  previousAssignee: string;
  createdAt: string;
  updatedAt: string;
}

export interface INotification {
  _id: string;
  recipient: string;
  title: string;
  message: string;
  type:
  | "TASK_ASSIGNED"
  | "DEADLINE_APPROACHING"
  | "TASK_COMPLETED"
  | "TASK_ISSUE"
  | "DELAY_SUBMITTED"
  | "DELAY_REVIEWED"
  | "MEETING_SCHEDULED"
  | "MEETING_CANCELLED"
  | "TASK_UPDATE_REQUESTED"
  | "TASK_UPDATE_REVIEWED"
  | "LEAVE_REQUESTED"
  | "LEAVE_REVIEWED"
  | "LEAVE_WITHDRAWN"
  | "HOLIDAY_ADDED"
  | "AUTO_LEAVE_MARKED"
  | "WORKLOG_CORRECTION_SUBMITTED"
  | "WORKLOG_CORRECTION_APPROVED"
  | "WORKLOG_CORRECTION_REJECTED"
  | "GENERAL";
  relatedTask?: string;
  dedupeKey?: string;
  isRead: boolean;
  createdAt: string;
}

export interface IDepartment {
  _id: string;
  name: string;
  description?: string;
  createdAt: string;
}

export type ConversationType = "DIRECT" | "GROUP";

export interface IConversation {
  _id: string;
  type: ConversationType;
  isGlobal: boolean;
  name?: string;
  participants: string[];
  createdBy?: string;
  lastMessageText?: string;
  lastMessageAt?: string;
  lastMessageBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IMessage {
  _id: string;
  conversation: string;
  sender: string;
  content: string;
  readBy: string[];
  createdAt: string;
}

export interface ChatContact {
  _id: string;
  name: string;
  role: UserRole;
  department?: string;
  isActive: boolean;
}

export interface ConversationListItem extends IConversation {
  displayName: string;
  otherParticipant?: ChatContact;
  unreadCount: number;
}

export type MeetingType = "IN_APP" | "EXTERNAL";
export type MeetingStatus = "SCHEDULED" | "ONGOING" | "COMPLETED" | "CANCELLED";
export type CallKind = "AUDIO" | "VIDEO";

export interface IMeeting {
  _id: string;
  title: string;
  description?: string;
  organizer: string;
  participants: string[];
  scheduledAt: string;
  durationMinutes: number;
  meetingType: MeetingType;
  callType: CallKind;
  externalLink?: string;
  status: MeetingStatus;
  call?: string;
  createdAt: string;
  updatedAt: string;
}

export type CallType = "DIRECT" | "MEETING";
export type CallStatus = "RINGING" | "ACTIVE" | "ENDED";
export type CallParticipantStatus = "RINGING" | "JOINED" | "DECLINED" | "LEFT";

export interface ICallParticipant {
  user: string;
  status: CallParticipantStatus;
  joinedAt?: string;
  leftAt?: string;
}

export interface ICall {
  _id: string;
  type: CallType;
  callType: CallKind;
  conversation?: string;
  meeting?: string;
  initiator: string;
  participants: ICallParticipant[];
  status: CallStatus;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type SignalType = "OFFER" | "ANSWER" | "ICE_CANDIDATE";

export interface ICallSignal {
  _id: string;
  call: string;
  from: string;
  to: string;
  type: SignalType;
  payload: unknown;
  createdAt: string;
}

/** Shape returned by GET /api/calls/[roomId] — participants are populated. */
export interface ICallStateParticipant {
  user: { _id: string; name: string; role: UserRole; department?: string };
  status: CallParticipantStatus;
  joinedAt?: string;
  leftAt?: string;
}

export interface ICallState extends Omit<ICall, "participants"> {
  participants: ICallStateParticipant[];
}

export interface IHoliday {
  _id: string;
  title: string;
  date: string;
  description?: string;
  type: "PUBLIC" | "OPTIONAL";
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ILeaveRequest {
  _id: string;
  requestedBy: string;
  requestedByName: string;
  requestedByRole: UserRole;
  department?: string;
  leaveFrom: string;
  leaveTo: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
  withdrawnBy?: string;
  withdrawnAt?: string;
  withdrawalReason?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Singleton app-wide configuration document. Currently just holds the
 * Super Admin's chosen leave approver (an Admin who, alongside any Super
 * Admin, can approve/reject leave requests).
 */
export interface IAppSettings {
  _id: string;
  leaveApprover?: string;
  leaveApproverName?: string;
  updatedAt: string;
}

export type EquipmentCategory = "CAMERA" | "LENS" | "AUDIO" | "LIGHTING" | "GRIP" | "DRONE" | "STORAGE" | "OTHER";

export interface IEquipment {
  _id: string;
  name: string;
  category: EquipmentCategory;
  code?: string;
  notes?: string;
  totalQuantity: number;
  /** Computed server-side for the requested booking window (usable stock minus peak overlap); not persisted. */
  availableQuantity?: number;
  usableQuantity?: number;
  damagedOrMissingQuantity?: number;
  isActive: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface IShootLogItem {
  equipment: string;
  equipmentName: string;
  category: EquipmentCategory;
  quantity: number;
  returnedQuantity?: number;
  missingQuantity?: number;
  takeNote?: string;
  returnCondition?: "OK" | "DAMAGED" | "MISSING";
  returnNote?: string;
}

/**
 * A material log entry: equipment checked out by someone for a shoot, and
 * (once they're back) the corresponding return details — the digital
 * version of the DOP's equipment sign-out sheet.
 */
export interface IDopCategory {
  _id: string;
  id: string;
  name: string;
  code: string;
  description?: string;
  isActive: boolean;
  userCount?: number;
  assignmentCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface IShootAssignment {
  _id: string;
  id: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  dopCategoryId: string;
  dopCategoryName?: string;
  dopCategoryCode?: string;
  roleNote?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface IShootLog {
  _id: string;
  shootTitle: string;
  shootDate: string;
  startAt?: string;
  endAt?: string;
  shootDateKey?: string;
  location?: string;
  takenBy: string;
  takenByName: string;
  takenByRole: UserRole;
  items: IShootLogItem[];
  assignments?: IShootAssignment[];
  status: "OUT" | "RETURNED";
  isUnreturned?: boolean;
  checkedOutAt: string;
  returnedAt?: string;
  returnNote?: string;
  cancelledAt?: string;
  cancelReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IClient {
  _id: string;
  name: string;
  description?: string;
  isActive: boolean;
  /** Link to the client's pitch/creative deck. */
  deckLink?: string;
  /** Link to where finished deliverables live for this client. */
  deliverablesLink?: string;
  /** Drive link (or any link) to the client's raw/working content. */
  contentLink?: string;
  /** MOU / contract link — only ever sent to Super Admins by the API. */
  mouLink?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * One entry on a client's content delivery calendar — a date something is
 * due out to that client, plus what it is.
 */
export interface IDeliveryEvent {
  _id: string;
  client: string;
  title: string;
  date: string;
  description?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardStats {
  totalEmployees: number;
  activeEmployees: number;
  inactiveEmployees: number;
  pendingTasks: number;
  inProgressTasks: number;
  completedTasks: number;
  delayedTasks: number;
  issueTasks: number;
  upcomingDeadlines: number;
}

export interface IWorkLogActivityItem {
  title: string;
  description?: string;
  task?: string;
  status?: "WORKING" | "COMPLETED" | "DELAYED" | "ON_HOLD";
  durationMinutes?: number;
}

export type AttendanceStatus = "PRESENT" | "LEAVE";
export type AttendanceSource =
  | "WORKLOG_SUBMISSION"
  | "AUTO_WORKLOG_MISSING"
  | "APPROVED_LEAVE_REQUEST"
  | "CORRECTION_APPROVAL";

export interface IAttendance {
  _id: string;
  employee: string;
  employeeName: string;
  employeeCode?: string;
  department?: string;
  date: string;
  dateKey: string;
  status: AttendanceStatus;
  source: AttendanceSource;
  workLog?: string | null;
  leaveRequest?: string | null;
  correctionRequest?: string | null;
  approvedBy?: string | null;
  approvedByName?: string;
  markedAt: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface IAttendanceAuditLog {
  _id: string;
  attendance?: string | null;
  employee: string;
  employeeName: string;
  date: string;
  dateKey: string;
  actor?: string | null;
  actorName: string;
  actorRole: "SYSTEM" | "SUPER_ADMIN" | "ADMIN" | "EMPLOYEE";
  action:
    | "AUTO_MARKED_LEAVE"
    | "WORKLOG_PRESENT"
    | "LEAVE_APPROVED"
    | "CORRECTION_APPROVED"
    | "CORRECTION_REJECTED";
  source: string;
  previousStatus: string;
  newStatus: string;
  reason: string;
  correctionRequest?: string | null;
  workLog?: string | null;
  occurredAt: string;
}

export type CorrectionRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

export interface IWorkLogCorrectionRequest {
  _id: string;
  employee: string;
  employeeName: string;
  employeeCode?: string;
  employeeRole: UserRole;
  department?: string;
  date: string;
  dateKey: string;
  reason: string;
  workPerformed: string;
  tasks?: string[];
  taskReferenceText?: string;
  activities?: IWorkLogActivityItem[];
  attachment?: {
    key?: string;
    url?: string;
    filename?: string;
    contentType?: string;
    size?: number;
  };
  attendanceStatusAtRequest: string;
  status: CorrectionRequestStatus;
  submittedAt: string;
  reviewedBy?: string | null;
  reviewedByName?: string;
  reviewedAt?: string | null;
  reviewRemarks?: string;
  createdWorkLog?: string | null;
  createdAt: string;
  updatedAt: string;
}
