import { inject } from '@angular/core'
import { ActivatedRouteSnapshot, ResolveFn, RouterStateSnapshot, Routes } from '@angular/router'
import { CanDeactivateGuard, ServerService, UserRightGuard } from '@app/core'
import { CustomPageService } from '@app/shared/shared-main/custom-page/custom-page.service'
import {
  CustomConfig,
  UserRight,
  VideoCommentPolicyType,
  ConstantLabel,
  VideoPrivacyType,
  VideoRecommendationScopeType
} from '@peertube/peertube-models'
import { map } from 'rxjs'
import { AdminConfigService } from '../../shared/shared-admin/admin-config.service'
import { InstanceLogoService } from '../../shared/shared-instance/instance-logo.service'
import { PlayerSettingsService } from '@app/shared/shared-video/player-settings.service'

export const customConfigResolver: ResolveFn<CustomConfig> = (_route: ActivatedRouteSnapshot, _state: RouterStateSnapshot) => {
  return inject(AdminConfigService).getCustomConfig()
}

export const homepageResolver: ResolveFn<string> = (_route: ActivatedRouteSnapshot, _state: RouterStateSnapshot) => {
  return inject(CustomPageService).getInstanceHomepage()
    .pipe(map(({ content }) => content))
}

export const categoriesResolver: ResolveFn<ConstantLabel<number>[]> = (_route: ActivatedRouteSnapshot, _state: RouterStateSnapshot) => {
  return inject(ServerService).getVideoCategories()
}

export const languagesResolver: ResolveFn<ConstantLabel<string>[]> = (_route: ActivatedRouteSnapshot, _state: RouterStateSnapshot) => {
  return inject(ServerService).getVideoLanguages()
}

export const licencesResolver: ResolveFn<ConstantLabel<number>[]> = (_route: ActivatedRouteSnapshot, _state: RouterStateSnapshot) => {
  return inject(ServerService).getVideoLicences()
}

export const privaciesResolver: ResolveFn<ConstantLabel<VideoPrivacyType>[]> = (
  _route: ActivatedRouteSnapshot,
  _state: RouterStateSnapshot
) => {
  return inject(ServerService).getVideoPrivacies()
}

export const commentPoliciesResolver: ResolveFn<ConstantLabel<VideoCommentPolicyType>[]> = (
  _route: ActivatedRouteSnapshot,
  _state: RouterStateSnapshot
) => {
  return inject(ServerService).getCommentPolicies()
}

export const recommendationScopesResolver: ResolveFn<ConstantLabel<VideoRecommendationScopeType>[]> = (
  _route: ActivatedRouteSnapshot,
  _state: RouterStateSnapshot
) => {
  return inject(ServerService).getRecommendationScopes()
}

export const logosResolver: ResolveFn<ReturnType<InstanceLogoService['getAllLogos']>> = (
  _route: ActivatedRouteSnapshot,
  _state: RouterStateSnapshot
) => {
  return inject(InstanceLogoService).getAllLogos()
}

export const configRoutes: Routes = [
  {
    path: 'config',
    canActivate: [ UserRightGuard ],
    data: {
      userRight: UserRight.MANAGE_CONFIGURATION
    },
    resolve: {
      customConfig: customConfigResolver
    },
    providers: [
      InstanceLogoService,
      PlayerSettingsService
    ],
    loadComponent: () => import('./admin-config.component').then(m => m.AdminConfigComponent),
    children: [
      {
        // Old path with PeerTube < 7.3
        path: 'edit-custom',
        redirectTo: 'information',
        pathMatch: 'full'
      },
      {
        path: '',
        redirectTo: 'information',
        pathMatch: 'full'
      },
      {
        path: 'homepage',
        loadComponent: () => import('./pages/admin-config-homepage.component').then(m => m.AdminConfigHomepageComponent),
        canDeactivate: [ CanDeactivateGuard ],
        resolve: {
          homepageContent: homepageResolver
        },
        data: {
          meta: {
            title: $localize`Edit your platform homepage`
          }
        }
      },
      {
        path: 'customization',
        loadComponent: () => import('./pages/admin-config-customization.component').then(m => m.AdminConfigCustomizationComponent),
        canDeactivate: [ CanDeactivateGuard ],
        data: {
          meta: {
            title: $localize`Platform customization`
          }
        }
      },
      {
        path: 'information',
        loadComponent: () => import('./pages/admin-config-information.component').then(m => m.AdminConfigInformationComponent),
        canDeactivate: [ CanDeactivateGuard ],
        resolve: {
          categories: categoriesResolver,
          languages: languagesResolver
        },
        data: {
          meta: {
            title: $localize`Platform information`
          }
        }
      },
      {
        path: 'logo',
        loadComponent: () => import('./pages/admin-config-logo.component').then(m => m.AdminConfigLogoComponent),
        canDeactivate: [ CanDeactivateGuard ],
        resolve: {
          logos: logosResolver
        },
        data: {
          meta: {
            title: $localize`Platform logos`
          }
        }
      },
      {
        path: 'general',
        loadComponent: () => import('./pages/admin-config-general.component').then(m => m.AdminConfigGeneralComponent),
        canDeactivate: [ CanDeactivateGuard ],
        resolve: {
          privacies: privaciesResolver,
          licences: licencesResolver,
          commentPolicies: commentPoliciesResolver,
          recommendationScopes: recommendationScopesResolver
        },
        data: {
          meta: {
            title: $localize`General configuration`
          }
        }
      },
      {
        path: 'vod',
        loadComponent: () => import('./pages/admin-config-vod.component').then(m => m.AdminConfigVODComponent),
        canDeactivate: [ CanDeactivateGuard ],
        data: {
          meta: {
            title: $localize`VOD configuration`
          }
        }
      },
      {
        path: 'live',
        loadComponent: () => import('./pages/admin-config-live.component').then(m => m.AdminConfigLiveComponent),
        canDeactivate: [ CanDeactivateGuard ],
        data: {
          meta: {
            title: $localize`Live configuration`
          }
        }
      },
      {
        path: 'advanced',
        loadComponent: () => import('./pages/admin-config-advanced.component').then(m => m.AdminConfigAdvancedComponent),
        canDeactivate: [ CanDeactivateGuard ],
        data: {
          meta: {
            title: $localize`Advanced configuration`
          }
        }
      }
    ]
  }
]
