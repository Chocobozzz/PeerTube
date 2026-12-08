import {
  HTTP_INTERCEPTORS,
  HttpContextToken,
  HttpErrorResponse,
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest
} from '@angular/common/http'
import { Injectable, Injector, inject } from '@angular/core'
import { Router } from '@angular/router'
import { AuthService } from '@app/core/auth/auth.service'
import { getBackendUrl } from '@app/helpers'
import {
  HttpStatusCode,
  OAuth2ErrorCode,
  OAuth2ErrorCodeType,
  PeerTubeProblemDocument,
  ServerErrorCode,
  ServerErrorCodeType
} from '@peertube/peertube-models'
import { isBackendRequest } from '@root-helpers/url'
import { Observable, throwError as observableThrowError, of } from 'rxjs'
import { catchError, switchMap } from 'rxjs/operators'

// Set it on a request whose caller handles a 401 response, instead of redirecting to the 401 page
export const SKIP_UNAUTHENTICATED_REDIRECT = new HttpContextToken<boolean>(() => false)

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  private injector = inject(Injector)
  private router = inject(Router)

  private authService: AuthService

  intercept (req: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
    if (this.authService === undefined) {
      this.authService = this.injector.get(AuthService)
    }

    const authReq = this.cloneRequestWithAuth(req)

    // Pass on the cloned request instead of the original request
    // Catch 401 errors (refresh token expired)
    return next.handle(authReq)
      .pipe(
        catchError((err: HttpErrorResponse) => {
          const error = err.error as PeerTubeProblemDocument

          const bypassCodes = new Set<ServerErrorCodeType | OAuth2ErrorCodeType>([
            ServerErrorCode.VIDEO_REQUIRES_PASSWORD,
            ServerErrorCode.INCORRECT_VIDEO_PASSWORD,
            ServerErrorCode.CURRENT_PASSWORD_IS_INVALID
          ])

          if (error?.code && bypassCodes.has(error.code)) {
            return observableThrowError(() => err)
          }

          if (!this.authService.isOTPMissingError(err)) {
            if (err.status === HttpStatusCode.UNAUTHORIZED_401 && error?.code === OAuth2ErrorCode.INVALID_TOKEN) {
              return this.handleTokenExpired(req, next)
            }

            if (err.status === HttpStatusCode.UNAUTHORIZED_401 && req.context.get(SKIP_UNAUTHENTICATED_REDIRECT) !== true) {
              return this.handleNotAuthenticated(err)
            }
          }

          return observableThrowError(() => err)
        })
      )
  }

  private handleTokenExpired (req: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
    return this.authService.refreshAccessToken()
      .pipe(
        switchMap(() => {
          const authReq = this.cloneRequestWithAuth(req)

          return next.handle(authReq)
        })
      )
  }

  private cloneRequestWithAuth (req: HttpRequest<any>) {
    const authHeaderValue = this.authService.getRequestHeaderValue()

    const sameOrigin = isBackendRequest(getBackendUrl(), req.url)

    if (authHeaderValue === null || !sameOrigin) {
      return req
    }

    // Clone the request to add the new header
    return req.clone({ headers: req.headers.set('Authorization', authHeaderValue) })
  }

  private handleNotAuthenticated (err: HttpErrorResponse): Observable<any> {
    this.router.navigate([ '/401' ], { state: { obj: err }, skipLocationChange: true })
    return of(err.message)
  }
}

export const AUTH_INTERCEPTOR_PROVIDER = {
  provide: HTTP_INTERCEPTORS,
  useClass: AuthInterceptor,
  multi: true
}
