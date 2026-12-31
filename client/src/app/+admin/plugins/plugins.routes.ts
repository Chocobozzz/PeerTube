import { Routes } from '@angular/router'
import { UserRightGuard } from '@app/core'
import { UserRight } from '@peertube/peertube-models'

export const pluginsRoutes: Routes = [
  {
    path: 'plugins',
    canActivate: [ UserRightGuard ],
    data: {
      userRight: UserRight.MANAGE_PLUGINS
    },
    children: [
      {
        path: '',
        redirectTo: 'list-installed?pluginType=1',
        pathMatch: 'full'
      },
      {
        path: 'list-installed',
        loadComponent: () => import('./plugin-list-installed/plugin-list-installed.component').then(m => m.PluginListInstalledComponent),
        data: {
          meta: {
            title: $localize`List installed plugins`
          }
        }
      },
      {
        path: 'search',
        loadComponent: () => import('./plugin-search/plugin-search.component').then(m => m.PluginSearchComponent),
        data: {
          meta: {
            title: $localize`Search plugins`
          }
        }
      },
      {
        path: 'show/:npmName',
        loadComponent: () => import('./plugin-show-installed/plugin-show-installed.component').then(m => m.PluginShowInstalledComponent),
        data: {
          meta: {
            title: $localize`Show plugin`
          }
        }
      }
    ]
  }
]
