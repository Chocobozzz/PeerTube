import { Route, Routes, UrlSegment } from '@angular/router'
import { InstanceFollowService } from '@app/shared/shared-instance/instance-follow.service'
import { CustomPageService } from '@app/shared/shared-main/custom-page/custom-page.service'
import { AbuseService } from '@app/shared/shared-moderation/abuse.service'
import { AutomaticTagService } from '@app/shared/shared-moderation/automatic-tag.service'
import { BlocklistService } from '@app/shared/shared-moderation/blocklist.service'
import { BulkService } from '@app/shared/shared-moderation/bulk.service'
import { VideoBlockService } from '@app/shared/shared-moderation/video-block.service'
import { FindInBulkService } from '@app/shared/shared-search/find-in-bulk.service'
import { SearchService } from '@app/shared/shared-search/search.service'
import { TwoFactorService } from '@app/shared/shared-users/two-factor.service'
import { UserAdminService } from '@app/shared/shared-users/user-admin.service'
import { VideoCommentService } from '@app/shared/shared-video-comment/video-comment.service'
import { WatchedWordsListService } from '@app/shared/shared-watched-words/watched-words-list.service'
import { AdminConfigService } from '../shared/shared-admin/admin-config.service'
import { PluginApiService } from '../shared/shared-admin/plugin-api.service'
import { AdminModerationComponent } from './admin-moderation.component'
import { AdminOverviewComponent } from './admin-overview.component'
import { AdminSettingsComponent } from './admin-settings.component'
import { configRoutes } from './config/config.routes'
import { followsRoutes } from './follows/follows.routes'
import { moderationRoutes } from './moderation/moderation.routes'
import { AdminRegistrationService } from './moderation/registration-list/admin-registration.service'
import { overviewRoutes } from './overview/overview.routes'
import { VideoAdminService } from './overview/videos/video-admin.service'
import { pluginsRoutes } from './plugins/plugins.routes'
import { AuditLogService } from './system/audit-logs/audit-log.service'
import { DebugService } from './system/debug/debug.service'
import { JobService } from './system/jobs/job.service'
import { LogsService } from './system/logs/logs.service'
import { RunnerService } from './system/runners/runner.service'
import { systemRoutes } from './system/system.routes'

const commonConfig = {
  path: '',
  providers: [
    BlocklistService,
    UserAdminService,
    BulkService,
    AdminRegistrationService,
    AuditLogService,
    CustomPageService,
    DebugService,
    InstanceFollowService,
    JobService,
    LogsService,
    PluginApiService,
    RunnerService,
    TwoFactorService,
    UserAdminService,
    VideoAdminService,
    VideoBlockService,
    VideoCommentService,
    AdminConfigService,
    AbuseService,
    FindInBulkService,
    SearchService,
    WatchedWordsListService,
    AutomaticTagService
  ]
}

function isOverviewRoute (segments: UrlSegment[]) {
  if (segments.length === 0) return false

  const rootPath = segments[0].path

  return overviewRoutes.some(r => r.path === rootPath || r.path.startsWith(`${rootPath}/`))
}

function isModerationRoute (segments: UrlSegment[]) {
  if (segments.length === 0) return false

  const rootPath = segments[0].path

  return moderationRoutes.some(r => r.path === rootPath || r.path.startsWith(`${rootPath}/`))
}

function baseSettingsPathRedirect ({ url }: { url: UrlSegment[] }) {
  return `/admin/settings/${url.map(u => u.path).join('/')}`
}

export default [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'overview'
  },

  {
    ...commonConfig,

    component: AdminModerationComponent,
    canMatch: [
      (_route: Route, segments: UrlSegment[]) => {
        return isModerationRoute(segments)
      }
    ],

    children: moderationRoutes
  },

  {
    ...commonConfig,

    component: AdminOverviewComponent,
    canMatch: [
      (_route: Route, segments: UrlSegment[]) => {
        return isOverviewRoute(segments)
      }
    ],

    children: overviewRoutes
  },

  {
    path: 'config',
    pathMatch: 'prefix',
    redirectTo: baseSettingsPathRedirect
  },

  {
    path: 'follows',
    pathMatch: 'prefix',
    redirectTo: baseSettingsPathRedirect
  },

  {
    path: 'system',
    pathMatch: 'prefix',
    redirectTo: baseSettingsPathRedirect
  },

  {
    path: 'plugins',
    pathMatch: 'prefix',
    redirectTo: baseSettingsPathRedirect
  },

  {
    ...commonConfig,

    path: 'settings',
    component: AdminSettingsComponent,
    canMatch: [
      (_route: Route, segments: UrlSegment[]) => {
        return !isOverviewRoute(segments) && !isModerationRoute(segments)
      }
    ],

    children: [
      {
        path: '',
        redirectTo: 'config',
        pathMatch: 'full'
      },

      ...configRoutes,
      ...followsRoutes,
      ...systemRoutes,
      ...pluginsRoutes
    ]
  }
] satisfies Routes
