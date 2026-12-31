import { Routes } from '@angular/router'
import { UserRightGuard } from '@app/core'
import { UserRight } from '@peertube/peertube-models'

export const followsRoutes: Routes = [
  {
    path: 'follows',
    canActivate: [ UserRightGuard ],
    data: {
      userRight: UserRight.MANAGE_SERVER_FOLLOW
    },
    children: [
      {
        path: '',
        redirectTo: 'following-list',
        pathMatch: 'full'
      },
      {
        path: 'following-list',
        loadComponent: () => import('./following-list/following-list.component').then(m => m.FollowingListComponent),
        data: {
          meta: {
            title: $localize`Following`
          }
        }
      },
      {
        path: 'followers-list',
        loadComponent: () => import('./followers-list/followers-list.component').then(m => m.FollowersListComponent),
        data: {
          meta: {
            title: $localize`Followers`
          }
        }
      },
      {
        path: 'following-add',
        redirectTo: 'following-list'
      },
      {
        path: 'video-redundancies-list',
        loadComponent: () =>
          import('./video-redundancies-list/video-redundancies-list.component').then(m => m.VideoRedundanciesListComponent),
        data: {
          meta: {
            title: $localize`Redundancy`
          }
        }
      }
    ]
  }
]
