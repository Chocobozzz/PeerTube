import { inject, Injectable } from '@angular/core'
import { ServerService } from '@app/core'
import { CustomMarkupPrebuilt, CustomMarkupService } from '@app/shared/shared-custom-markup/custom-markup.service'
import { AboutHTML, InstanceService } from '@app/shared/shared-main/instance/instance.service'
import { About, ServerConfig } from '@peertube/peertube-models'
import { forkJoin, Observable } from 'rxjs'
import { map, switchMap } from 'rxjs/operators'

export type ResolverData = {
  serverConfig: ServerConfig
  about: About
  languages: string[]
  categories: string[]
  aboutHTML: AboutHTML
  description: CustomMarkupPrebuilt
}

@Injectable()
export class AboutInstanceResolver {
  private instanceService = inject(InstanceService)
  private customMarkupService = inject(CustomMarkupService)
  private serverService = inject(ServerService)

  resolve (): Observable<ResolverData> {
    return forkJoin([
      this.buildInstanceAboutObservable(),
      this.serverService.getConfig()
    ]).pipe(
      map(([
        [ about, languages, categories, aboutHTML, descriptionBuildResult ],
        serverConfig
      ]) => {
        return {
          serverConfig,
          about,
          languages,
          categories,
          aboutHTML,
          description: descriptionBuildResult
            ? { markup: about.instance.description, buildResult: descriptionBuildResult }
            : undefined
        }
      })
    )
  }

  private buildInstanceAboutObservable () {
    return this.instanceService.getAboutWithCache()
      .pipe(
        switchMap(about => {
          return forkJoin([
            Promise.resolve(about),
            this.instanceService.buildTranslatedLanguages(about),
            this.instanceService.buildTranslatedCategories(about),
            this.instanceService.buildHtml(about),

            about.instance.description
              ? this.customMarkupService.buildElement(about.instance.description)
              : Promise.resolve(undefined)
          ])
        })
      )
  }
}
