import { Routes } from '@angular/router'
import { UserRightGuard } from '@app/core'
import { UserRight } from '@peertube/peertube-models'

export const RunnersRoutes: Routes = [
  {
    path: 'runners',
    canActivate: [ UserRightGuard ],
    data: {
      userRight: UserRight.MANAGE_RUNNERS
    },
    children: [
      {
        path: '',
        redirectTo: 'jobs-list',
        pathMatch: 'full'
      },

      {
        path: 'jobs-list',
        loadComponent: () => import('./runner-job-list/runner-job-list.component').then(m => m.RunnerJobListComponent),
        data: {
          meta: {
            title: $localize`List runner jobs`
          }
        }
      },

      {
        path: 'runners-list',
        loadComponent: () => import('./runner-list/runner-list.component').then(m => m.RunnerListComponent),
        data: {
          meta: {
            title: $localize`List remote runners`
          }
        }
      },

      {
        path: 'registration-tokens-list',
        loadComponent: () =>
          import('./runner-registration-token-list/runner-registration-token-list.component')
            .then(m => m.RunnerRegistrationTokenListComponent),
        data: {
          meta: {
            title: $localize`List registration runner tokens`
          }
        }
      }
    ]
  }
]
