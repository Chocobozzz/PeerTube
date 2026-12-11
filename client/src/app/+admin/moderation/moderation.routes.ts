import { Routes } from '@angular/router'
import { UserRightGuard } from '@app/core'
import { UserRight } from '@peertube/peertube-models'
import { automaticTagPoliciesAdminResolver } from './automatic-tag-policies/automatic-tag-policies-admin.resolver'

export const moderationRoutes: Routes = [
  {
    path: 'moderation',
    children: [
      {
        path: '',
        redirectTo: 'abuses/list',
        pathMatch: 'full'
      },
      {
        path: 'video-abuses',
        redirectTo: 'abuses/list',
        pathMatch: 'full'
      },
      {
        path: 'video-abuses/list',
        redirectTo: 'abuses/list',
        pathMatch: 'full'
      },
      {
        path: 'abuses/list',
        loadComponent: () => import('./abuse-list/abuse-list.component').then(m => m.AbuseListComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_ABUSES,
          meta: {
            title: $localize`Reports`
          }
        }
      },

      {
        path: 'video-blacklist',
        redirectTo: 'video-blocks/list',
        pathMatch: 'full'
      },
      {
        path: 'video-auto-blacklist',
        redirectTo: 'video-blocks/list',
        pathMatch: 'full'
      },
      {
        path: 'video-auto-blacklist/list',
        redirectTo: 'video-blocks/list',
        pathMatch: 'full'
      },
      {
        path: 'video-blocks/list',
        loadComponent: () => import('./video-block-list/video-block-list.component').then(m => m.VideoBlockListComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_VIDEO_BLACKLIST,
          meta: {
            title: $localize`Blocked videos`
          }
        }
      },

      {
        path: 'registrations/list',
        loadComponent: () => import('./registration-list/registration-list.component').then(m => m.RegistrationListComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_REGISTRATIONS,
          meta: {
            title: $localize`User registrations`
          }
        }
      },

      // We moved this component in admin overview pages
      {
        path: 'video-comments',
        redirectTo: 'video-comments/list',
        pathMatch: 'full'
      },
      {
        path: 'video-comments/list',
        redirectTo: '/admin/overview/comments/list',
        pathMatch: 'full'
      },

      {
        path: 'blocklist/accounts',
        loadComponent: () =>
          import('./instance-blocklist/instance-account-blocklist.component').then(m => m.InstanceAccountBlocklistComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_SERVER_ACCOUNTS_BLOCKLIST,
          meta: {
            title: $localize`Muted accounts`
          }
        }
      },
      {
        path: 'blocklist/servers',
        loadComponent: () =>
          import('./instance-blocklist/instance-server-blocklist.component').then(m => m.InstanceServerBlocklistComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_SERVER_SERVERS_BLOCKLIST,
          meta: {
            title: $localize`Muted platforms`
          }
        }
      },

      {
        path: 'blocklist/subscriptions',
        loadComponent: () =>
          import('./instance-blocklist/instance-blocklist-subscriptions.component').then(m => m.InstanceBlocklistSubscriptionsComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_SERVER_BLOCKLIST_SUBSCRIPTIONS,
          meta: {
            title: $localize`Mute list subscriptions`
          }
        }
      },

      {
        path: 'watched-words/list',
        loadComponent: () => import('./watched-words-list/watched-words-list-admin.component').then(m => m.WatchedWordsListAdminComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_INSTANCE_WATCHED_WORDS,
          meta: {
            title: $localize`Watched words`
          }
        }
      },

      {
        path: 'watched-words/subscriptions',
        loadComponent: () =>
          import('./watched-words-subscriptions/watched-words-subscriptions.component').then(m => m.WatchedWordsSubscriptionsComponent),
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_INSTANCE_WATCHED_WORDS,
          meta: {
            title: $localize`Watched words subscriptions`
          }
        }
      },

      {
        path: 'watched-words/automatic-tag-policies',
        loadComponent: () =>
          import('./automatic-tag-policies/automatic-tag-policies-admin.component').then(m => m.AutomaticTagPoliciesAdminComponent),
        resolve: {
          tags: automaticTagPoliciesAdminResolver
        },
        canActivate: [ UserRightGuard ],
        data: {
          userRight: UserRight.MANAGE_INSTANCE_AUTO_TAGS,
          meta: {
            title: $localize`Auto tag policies`
          }
        }
      }
    ]
  }
]
