import { Routes } from '@angular/router'
import { UserRightGuard } from '@app/core'
import { UserRight } from '@peertube/peertube-models'
import { RunnersRoutes } from './runners/runners.routes'

export const systemRoutes: Routes = [
  {
    path: 'system',
    children: [
      {
        path: '',
        redirectTo: 'jobs',
        pathMatch: 'full'
      },
      {
        path: 'jobs',
        canActivate: [ UserRightGuard ],
        loadComponent: () => import('./jobs/jobs.component').then(m => m.JobsComponent),
        data: {
          userRight: UserRight.MANAGE_JOBS,
          meta: {
            title: $localize`Jobs`
          }
        }
      },
      {
        path: 'logs',
        canActivate: [ UserRightGuard ],
        loadComponent: () => import('./logs/logs.component').then(m => m.LogsComponent),
        data: {
          userRight: UserRight.MANAGE_LOGS,
          meta: {
            title: $localize`Logs`
          }
        }
      },
      {
        path: 'audit-logs',
        canActivate: [ UserRightGuard ],
        loadComponent: () => import('./audit-logs/audit-log-list.component').then(m => m.AuditLogListComponent),
        data: {
          userRight: UserRight.MANAGE_LOGS,
          meta: {
            title: $localize`Audit logs`
          }
        }
      },
      {
        path: 'debug',
        canActivate: [ UserRightGuard ],
        loadComponent: () => import('./debug/debug.component').then(m => m.DebugComponent),
        data: {
          userRight: UserRight.MANAGE_DEBUG,
          meta: {
            title: $localize`Debug`
          }
        }
      },

      ...RunnersRoutes
    ]
  }
]
