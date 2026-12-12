import { distinctUntilChanged, map } from 'rxjs';
import { AppSelectComponent } from '../../core/components/app-select/app-select.component';
import { Entry } from '../../core/models/entry.model';
import { UpdateTimelineComponent } from '../../core/components/update-timeline/update-timeline.component';
import { SHARE_UPDATE_CONFIRM_TEXT, SHARE_UPDATE_CONFIRM_TITLE, isFriendUpdate, isPrivateNote } from '../../core/utils/friend-update';
import { LoadingService } from '../../core/services/loading.service';
import { CRUSH_STATUS_OPTIONS, OTHER_LABEL, crushStatusLabel, pronounLabel } from '../../core/config/crush-form-options';
import { PARKED_FEATURES_ENABLED } from '../../core/config/premium-features';
import { IconComponent } from '../../core/components/icon/icon.component';
import { Component, signal, inject, computed, OnDestroy, DestroyRef, effect, untracked } from '@angular/core';
import { FocusTrapDirective } from '../../core/a11y/focus-trap.directive';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { Location } from '@angular/common';
import { DataService } from '../../core/services/data.service';
import { ThemeService } from '../../core/services/theme.service';
import { MessagingService } from '../../core/services/messaging.service';
import { SecurityService } from '../../core/services/security.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { ModalService } from '../../core/services/modal.service';
import { SubscriptionTier, User } from '../../core/models/user.model';
import { FriendsApiService } from '../../core/services/friends-api.service';
import { CrushProfile, CrushStatus, FriendCompatibilityVote } from '../../core/models/crush-profile.model';
import { compatibilityLabel, compatibilityTrend, compatibilityZone, friendsRead, readGap } from '../../core/utils/compatibility';
import { AvatarRenderService } from '../../core/services/avatar-render.service';
import { CrushFormComponent } from '../../core/components/crush-form/crush-form.component';
import { CrushPhotoGalleryComponent } from '../../core/components/crush-photos/crush-photo-gallery.component';
import { CrushFormValue, crushAge, crushFormTextFields, crushToFormValue, emptyCrushFormValue, formValueToCrushPatch, parseCustomNotes } from '../../core/utils/crush-form.util';
import { CRUSH_FORM_FIELDS } from '../../core/services/crush-payload';

import { NavbarComponent } from '../../core/components/navbar/navbar.component';
import { UpgradePromptComponent } from '../../core/components/upgrade-prompt/upgrade-prompt.component';
import { FeatureGateService } from '../../core/services/feature-gate.service';
import { personName, PersonNamePipe } from '../../core/utils/person-name';

@Component({
  selector: 'app-profile-detail',
  standalone: true,
  styleUrl: './profile-detail.component.css',
  imports: [CommonModule, RouterModule, FormsModule, NavbarComponent, CrushFormComponent, UpgradePromptComponent, CrushPhotoGalleryComponent, FocusTrapDirective, IconComponent, AppSelectComponent, PersonNamePipe, UpdateTimelineComponent],
  template: `
    <div [style.background-color]="theme.colors().bg"
         [style.color]="theme.colors().text"
         [style.--primary]="theme.colors().primary"
         [style.--primary-hover]="theme.colors().primaryHover"
         [style.--bg-secondary]="theme.colors().bgSecondary"
         [style.--border]="theme.colors().border"
         [style.--text]="theme.colors().text"
         class="profile-container">
      <app-navbar></app-navbar>

      <div [style.background]="'linear-gradient(135deg, ' + theme.colors().primary + '22, ' + theme.colors().accent + '22)'"
           class="header-gradient-container">
        <a href="#" (click)="goBack($event)" [style.color]="theme.colors().text" class="back-link">← {{ isReadOnlyFriendView() || friendCrushLoading() || friendCrushNotFound() || friendCrushError() ? 'Back' : 'Back to Your Stash' }}</a>
      </div>

      @if ((isReadOnlyFriendView() || previewAsFriend()) && crush(); as c) {
        <div class="profile-main-content">
          <!-- Only the owner's View as Friend preview gets a bar. A friend sees the crush first,
               with no "Shared by" bar: whose crush it is sits under the name (DEX-77). -->
          @if (previewAsFriend()) {
            <div [style.background-color]="theme.colors().bgSecondary"
                 [style.border]="'1px solid ' + theme.colors().border"
                 style="border-radius: 12px; padding: 10px 14px; margin-bottom: 16px; font-size: var(--fs-label); font-weight: 700; text-transform: uppercase; letter-spacing: 1px; display: flex; align-items: center; justify-content: space-between; gap: 12px;"
                 [style.color]="theme.colors().onBgPrimary">
              <span>👁 Preview · what friends you've shared with see</span>
              <button type="button" (click)="previewAsFriend.set(false)"
                      [style.color]="theme.colors().onBgPrimary"
                      [style.border]="'1px solid ' + theme.colors().primary"
                      style="background: transparent; padding: 6px 14px; border-radius: var(--radius-pill); font-size: var(--fs-small); text-transform: none; letter-spacing: 0; font-weight: 700; cursor: pointer;">
                Exit preview
              </button>
            </div>
          }
          <div [style.background-color]="theme.colors().bgSecondary"
               [style.border]="'1px solid ' + theme.colors().border"
               style="border-radius: 16px; padding: 24px; display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap;">
            <div class="profile-avatar-wrap">
              <app-crush-photo-gallery layout="hero" size="small" [crushId]="c.id" [mode]="previewAsFriend() ? 'preview' : 'viewer'" [nickname]="getCrushDisplayName(c)" [avatarUrl]="c.avatarUrl"></app-crush-photo-gallery>
            </div>
            <div style="flex: 1; min-width: 200px;">
              <!-- Same order as the owner's top card and the crush form (DEX-41). The name is the same
                   big heading as your own crush page, with chat as an icon beside it (DEX-77). -->
              <div class="profile-name-row">
                <h1 class="profile-name">{{ getCrushDisplayName(c) }}</h1>
                @if (friendCrushOwnerId(); as ownerId) {
                  <div class="profile-quick-actions">
                    <a [routerLink]="['/chat']"
                       [queryParams]="{ friendId: ownerId, friendName: friendCrushOwnerName() || 'Friend' }"
                       [style.border]="'1px solid ' + theme.colors().border"
                       class="profile-quick-action"
                       [attr.aria-label]="'Chat with ' + (friendCrushOwnerName() || 'your friend') + ' about ' + getCrushDisplayName(c)"
                       [title]="'Chat with ' + (friendCrushOwnerName() || 'your friend')">
                      <img src="icons/nav/chat.svg" alt="" class="friend-crush-chat-icon">
                    </a>
                  </div>
                }
              </div>
              <!-- Whose crush this is, in place of the old "Shared by" bar (DEX-77) -->
              @if (previewAsFriend() || friendCrushOwnerName()) {
                <p [style.color]="theme.colors().textSecondary" class="friend-crush-owner">{{ previewAsFriend() ? 'Your crush' : friendCrushOwnerName() + '’s crush' }}</p>
              }
              @if (crushOtherName(c); as other) {
                <p [style.color]="theme.colors().textSecondary" style="margin: 0 0 8px 0;">{{ other }}</p>
              }
              @if (c.headline) {
                <p class="profile-headline">{{ c.headline }}</p>
              }
              @if (crushSubtitle(c); as subtitle) {
                <p [style.color]="theme.colors().onBgPrimary" style="margin: 8px 0; font-size: var(--fs-label);">{{ subtitle }}</p>
              }
              <div class="profile-rating-row" aria-label="Rating">
                <span class="profile-rating-stars" [style.color]="theme.colors().onBgAccent">
                  @for (star of [1,2,3,4,5]; track star) { {{ (c.rating || 0) >= star ? '★' : '☆' }} }
                </span>
                @if (parkedFeaturesEnabled && (c.redFlags || 0) > 0) {
                  <button type="button" (click)="showRedFlagReason(c)"
                          [style.color]="theme.colors().danger" [style.border]="'1px solid #ef4444'"
                          class="profile-pill red-flag-chip-button" aria-label="Red flagged">🚩 Red flag</button>
                } @else if (parkedFeaturesEnabled) {
                  <span [style.color]="'#22c55e'" [style.border]="'1px solid #22c55e'" class="profile-pill" aria-label="No red flags">⚑ No flags</span>
                }
              </div>
              <div class="profile-status-row">
                <span [style.color]="theme.colors().onBgPrimary" [style.border]="'1px solid ' + theme.colors().primary" class="profile-pill profile-pill--status">
                  Status: {{ statusLabel(c.status) }}
                </span>
              </div>
              @if (getRelationshipLabels(c).length) {
                <div class="profile-labels-row" aria-label="Additional relationship labels">
                  @for (label of getRelationshipLabels(c); track label) {
                    <span [style.color]="theme.colors().text"
                          [style.border]="'1px solid ' + theme.colors().border"
                          [style.background-color]="theme.colors().bg"
                          class="profile-pill profile-relationship-labels">
                      {{ label }}
                    </span>
                  }
                </div>
              }
              @if (crushKeyDetails(c).length) {
                <dl class="profile-key-details">
                  @for (d of crushKeyDetails(c); track d.label) {
                    <div class="profile-key-detail"><dt [style.color]="theme.colors().textSecondary">{{ d.label }}</dt><dd>{{ d.value }}</dd></div>
                  }
                </dl>
              }
              @if (c.bio) {
                <p style="margin-top: 12px; line-height: 1.6;">{{ c.bio }}</p>
              }

              @if (hasMoreCrushDetails()) {
                <button type="button"
                        (click)="toggleFullCrushDetails()"
                        [style.color]="theme.colors().onBgPrimary"
                        [style.border]="'1px solid ' + theme.colors().primary"
                        style="margin-top: 14px; background: transparent; border-radius: 999px; padding: 6px 14px; font-size: var(--fs-label); font-weight: 700; cursor: pointer;">
                  {{ showFullCrushDetails() ? 'Show less ▲' : 'Show more details ▼' }}
                </button>

                @if (showFullCrushDetails()) {
                  <div [style.border]="'1px solid ' + theme.colors().border"
                       class="read-only-details-panel"
                       style="border-radius: 10px; padding: 14px; margin-top: 12px; display: flex; flex-direction: column; gap: 8px; font-size: var(--fs-small);">
                    @if (birthdayLabel(c); as birthday) {
                      <p style="margin: 0;"><strong>Birthday:</strong> {{ birthday }}</p>
                    }
                    @if (c.pronouns) {
                      <p style="margin: 0;"><strong>Pronouns:</strong> {{ pronounLabel(c.pronouns) }}</p>
                    }
                    @if (c.category) {
                      <p style="margin: 0;"><strong>Category:</strong> {{ c.category }}</p>
                    }
                    @if (c.family) {
                      <p style="margin: 0;"><strong>Family:</strong> {{ c.family }}</p>
                    }
                    @if (c.friends?.length) {
                      <p style="margin: 0;"><strong>Their friends:</strong> {{ c.friends!.join(', ') }}</p>
                    }
                    @if (c.memorableMoments) {
                      <p style="margin: 0;"><strong>Memorable moments:</strong> {{ c.memorableMoments }}</p>
                    }
                    @if (c.hair?.length) {
                      <p style="margin: 0;"><strong>Hair:</strong> {{ c.hair?.join(', ') }}</p>
                    }
                    @if (c.eyes?.length) {
                      <p style="margin: 0;"><strong>Eyes:</strong> {{ c.eyes?.join(', ') }}</p>
                    }
                    @if (c.build?.length) {
                      <p style="margin: 0;"><strong>Build:</strong> {{ c.build?.join(', ') }}</p>
                    }
                    @if (c.heartbreakSong) {
                      <p style="margin: 0;"><strong>Heartbreak song:</strong> {{ c.heartbreakSong }}</p>
                    }
                    @if (c.heartbreakRecovery) {
                      <p style="margin: 0;"><strong>Heartbreak recovery:</strong> {{ c.heartbreakRecovery }}</p>
                    }
                    @if (parkedFeaturesEnabled && c.redFlagReason) {
                      <p style="margin: 0;" [style.color]="theme.colors().danger"><strong>Red flag notes:</strong> {{ c.redFlagReason }}</p>
                    }
                    @if (c.social?.instagram || c.social?.snapchat || c.social?.twitter || c.social?.facebook || c.social?.whatsapp) {
                      <div style="margin-top: 4px;">
                        <strong>Social:</strong>
                        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 4px;">
                          @if (c.social?.instagram) { <span>📷 {{ c.social?.instagram }}</span> }
                          @if (c.social?.snapchat) { <span>👻 {{ c.social?.snapchat }}</span> }
                          @if (c.social?.twitter) { <span>🐦 {{ c.social?.twitter }}</span> }
                          @if (c.social?.facebook) { <span>📘 {{ c.social?.facebook }}</span> }
                          @if (c.social?.whatsapp) { <span>💬 {{ c.social?.whatsapp }}</span> }
                        </div>
                      </div>
                    }
                  </div>
                }
              }
            </div>
          </div>

          <!-- The Tea: updates for friends (DEX-44), above Compatibility -->
          <section [style.background-color]="theme.colors().bgSecondary"
                   [style.border]="'1px solid ' + theme.colors().border"
                   style="border-radius: 16px; padding: 20px; margin-top: 16px;" aria-labelledby="friend-updates-title">
            <h3 id="friend-updates-title" [style.color]="theme.colors().onBgPrimary" class="extended-info-title" style="margin: 0;"><img src="icons/nav/tea.svg" alt="" style="width: 1.4em; height: 1.4em; vertical-align: -0.3em; margin-right: 6px;">The Tea</h3>
            <app-update-timeline [entries]="previewAsFriend() ? previewSharedEntries() : sharedEntriesForCrush()" [crushName]="getCrushDisplayName(c)"
                                 [interactive]="!previewAsFriend()"
                                 [sharedWith]="previewAsFriend() ? ownerSharedWithText(c) : friendSharedWithText(c)"></app-update-timeline>
            <!-- Friends react and tap the chat icon on updates (DEX-71). Off when you preview your own crush as a friend. -->
          </section>
          <!-- Compatibility: the owner's read, your friends' reads, and your own say -->
          <section [style.background-color]="theme.colors().bgSecondary"
                   [style.border]="'1px solid ' + theme.colors().border"
                   class="compat-card" aria-labelledby="compat-title-friend">
            <h2 id="compat-title-friend" class="compat-title">💞 Compatibility</h2>
            <div class="compat-block">
              <p [style.color]="theme.colors().textSecondary" class="compat-eyebrow">{{ previewAsFriend() ? 'Your read' : (friendCrushOwnerName() || 'Their') + (previewAsFriend() ? '' : '’s read') }}</p>
              @if (c.compatibility?.score != null) {
                <div class="compat-meter" role="img" [attr.aria-label]="'Owner read: ' + c.compatibility!.score + ' percent'">
                  <div class="compat-track"><span class="compat-marker" [style.left]="c.compatibility!.score + '%'" [style.border-color]="theme.colors().primary"></span></div>
                  <div class="compat-readout"><span class="compat-score">{{ c.compatibility!.score }}%</span> <span class="compat-zone">{{ compatLabel(c.compatibility!.score) }}</span></div>
                </div>
                @if (c.compatibility!.factors.length) {
                  <div class="compat-chips">
                    @for (factor of c.compatibility!.factors; track factor) { <span [style.border]="'1px solid ' + theme.colors().border" class="compat-chip">{{ factor }}</span> }
                  </div>
                }
                @if (c.compatibility!.note) { <p class="compat-note">“{{ c.compatibility!.note }}”</p> }
              } @else {
                <p [style.color]="theme.colors().textSecondary" class="compat-empty">No read yet.</p>
              }
            </div>
            <div class="compat-block">
              <p [style.color]="theme.colors().textSecondary" class="compat-eyebrow">Friends' read</p>
              @if (friendsReadFor(c); as fr) {
                <div class="compat-meter" role="img" [attr.aria-label]="'Friends read: ' + fr.average + ' percent from ' + fr.count + (fr.count === 1 ? ' friend' : ' friends')">
                  <div class="compat-track"><span class="compat-marker compat-marker--friends" [style.left]="fr.average + '%'" [style.border-color]="theme.colors().accent"></span></div>
                  <div class="compat-readout"><span class="compat-score">{{ fr.average }}%</span> <span class="compat-zone">{{ compatLabel(fr.average) }} · {{ fr.count }} {{ fr.count === 1 ? 'friend' : 'friends' }}</span></div>
                </div>
                @if (gapLine(c)) { <p class="compat-gap">{{ gapLine(c) }}</p> }
                <ul class="compat-votes">
                  @for (vote of c.friendCompatibility || []; track vote.userId) {
                    <li class="compat-vote" [style.border]="'1px solid ' + theme.colors().border">
                      <img [src]="vote.avatarUrl || 'https://i.pravatar.cc/150?u=' + vote.userId" [alt]="vote | personName" class="compat-vote-avatar">
                      <span class="compat-vote-body"><strong>{{ vote.userId === security.currentUserId() ? 'You' : ((vote | personName)) }}</strong> · {{ vote.score }}% {{ compatLabel(vote.score) }}@if (vote.note) { <span [style.color]="theme.colors().textSecondary"> — “{{ vote.note }}”</span> }</span>
                    </li>
                  }
                </ul>
              } @else {
                <p [style.color]="theme.colors().textSecondary" class="compat-empty">No friends have weighed in yet.</p>
              }
            </div>
            @if (!previewAsFriend()) {
              <div class="compat-block compat-weigh-in" [style.border-top]="'1px solid ' + theme.colors().border">
                <p [style.color]="theme.colors().textSecondary" class="compat-eyebrow">{{ myVote() ? 'Your read' : 'Weigh in' }}</p>
                <div class="compat-vote-readout" aria-live="polite">
                  <span class="compat-vote-emoji" aria-hidden="true">{{ compatZoneOf(voteScore())?.emoji || '💭' }}</span>
                  <span class="compat-vote-label">{{ compatZoneOf(voteScore())?.label || 'Slide to say how compatible they seem' }}</span>
                </div>
                <div class="compat-vote-meter">
                  <span aria-hidden="true">🧊</span>
                  <input type="range" min="0" max="100" step="1" [value]="voteScore() ?? 50" (input)="setVoteScore($event)"
                         [attr.aria-valuetext]="voteScore() === null ? 'Not rated' : compatLabel(voteScore()!) + ', ' + voteScore() + ' out of 100'"
                         aria-label="How compatible do they seem to you?" class="compat-vote-range" [style.--compat-color]="theme.colors().primary">
                  <span aria-hidden="true">🔥</span>
                </div>
                <input [ngModel]="voteNote()" (ngModelChange)="voteNote.set($event)" maxlength="300" placeholder="Why? (optional, the owner sees this)"
                       aria-label="Why do you think so?"
                       [style.background-color]="theme.colors().bg" [style.border]="'1px solid ' + theme.colors().border" [style.color]="theme.colors().text"
                       class="compat-vote-note">
                <div class="compat-vote-actions">
                  <button type="button" (click)="saveVote(c.id)" [disabled]="voteScore() === null || voteBusy()" class="action-btn-styled primary">{{ voteBusy() ? 'Saving…' : (myVote() ? 'Update my read' : 'Share my read') }}</button>
                  @if (myVote()) {
                    <button type="button" (click)="retractVote(c.id)" [disabled]="voteBusy()" class="action-btn-styled secondary">Remove</button>
                  }
                </div>
              </div>
            }
          </section>

        </div>
      } @else if (crush(); as c) {
        <div class="profile-main-content">
          @if (parkedFeaturesEnabled && safetyState() !== 'Draft') {
            <div [style.background-color]="theme.colors().bgSecondary"
                 [style.border]="'1px solid ' + (safetyState() === 'Urgent' ? '#ef4444' : theme.colors().border)"
                 style="position: sticky; top: 12px; z-index: 30; border-radius: 12px; padding: 12px 14px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
              <div>
                <div style="font-weight: 700;" [style.color]="safetyState() === 'Urgent' ? theme.colors().danger : theme.colors().onBgPrimary">
                  @if (safetyState() === 'Sent') { 🔒 Safety Check Active }
                  @if (safetyState() === 'Safe') { ✅ Safety Check Resolved }
                  @if (safetyState() === 'Urgent') { 🚨 Emergency Mode Active }
                </div>
                <div [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label); margin-top: 2px;">
                  Contacts: {{ selectedSafetyContactNames() || 'None selected' }} • Interval: {{ safetyDurationMinutes() }} min
                </div>
              </div>
              @if (safetyState() === 'Sent') {
                <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                  <button (click)="markSafe(c.id)" class="action-btn-styled safe">✅ Mark Safe</button>
                  <button (click)="triggerEmergency(c.id)" class="action-btn-styled urgent">🚨 URGENT</button>
                </div>
              }
            </div>
          }

          <!-- The crush's details and its update feed. Right after creating a crush the details
               come first; on every later visit the feed sits on top (DEX-48). -->
          <ng-template #crushDetails>
                @if (crushKeyDetails(c).length) {
                  <dl class="profile-key-details">
                    @for (d of crushKeyDetails(c); track d.label) {
                      <div class="profile-key-detail"><dt [style.color]="theme.colors().textSecondary">{{ d.label }}</dt><dd>{{ d.value }}</dd></div>
                    }
                  </dl>
                }
                @if (c.bio) {
                  <p [style.color]="theme.colors().textSecondary" class="profile-bio">{{ c.bio }}</p>
                }

                <!-- The rest of the details fold away on the finished profile (DEX-41) -->
                @if (hasOwnerMoreDetails()) {
                  <button type="button" (click)="toggleFullCrushDetails()" [attr.aria-expanded]="showFullCrushDetails()" aria-controls="profile-more-details"
                          [style.color]="theme.colors().onBgPrimary" [style.border]="'1px solid ' + theme.colors().primary"
                          class="profile-more-toggle">
                    {{ showFullCrushDetails() ? 'Fewer details ▲' : 'More details ▼' }}
                  </button>
                  @if (showFullCrushDetails()) {
                    <div id="profile-more-details" class="info-grid profile-more-details">
                      @if (birthdayLabel(c); as birthday) {
                        <div class="info-row-styled">
                          <span class="info-label">Birthday</span>
                          <span class="info-value">{{ birthday }}</span>
                        </div>
                      }
                      @if (c.pronouns) {
                        <div class="info-row-styled">
                          <span class="info-label">Pronouns</span>
                          <span class="info-value">{{ pronounLabel(c.pronouns) }}</span>
                        </div>
                      }
                      @if (c.hair?.length) {
                        <div class="info-row-styled">
                          <span class="info-label">Hair</span>
                          <span class="info-value">{{ listWithOther(c.hair, parsedNotes().hairNotes) }}</span>
                        </div>
                      }
                      @if (c.eyes?.length) {
                        <div class="info-row-styled">
                          <span class="info-label">Eyes</span>
                          <span class="info-value">{{ listWithOther(c.eyes, parsedNotes().eyeNotes) }}</span>
                        </div>
                      }
                      @if (c.build?.length) {
                        <div class="info-row-styled">
                          <span class="info-label">Build</span>
                          <span class="info-value">{{ listWithOther(c.build, parsedNotes().buildNotes) }}</span>
                        </div>
                      }
                      @if (c.family) {
                        <div class="info-row-styled">
                          <span class="info-label">Family</span>
                          <span class="info-value">{{ c.family }}</span>
                        </div>
                      }
                      @if (c.friends?.length) {
                        <div class="info-row-styled">
                          <span class="info-label">Friends</span>
                          <span class="info-value">{{ c.friends!.join(', ') }}</span>
                        </div>
                      }
                      @if (parsedNotes().relationshipNotes) {
                        <div class="info-row-styled full-width note-detail">
                          <span class="info-label">Relationship Notes</span>
                          <span class="info-value note-text">{{ parsedNotes().relationshipNotes }}</span>
                        </div>
                      }
                      @if (c.heartbreakSong) {
                        <div class="info-row-styled">
                          <span class="info-label">Heartbreak Song</span>
                          <span class="info-value">{{ c.heartbreakSong }}</span>
                        </div>
                      }
                      @if (c.heartbreakRecovery) {
                        <div class="info-row-styled full-width note-detail">
                          <span class="info-label">Healing Plan</span>
                          <span class="info-value note-text">{{ c.heartbreakRecovery }}</span>
                        </div>
                      }
                    </div>
                  }
                }
          </ng-template>
          <ng-template #updatesFeed>
              <!-- The Tea: updates for friends (DEX-44); everyone this crush is shared with sees these. -->
              <section class="extended-info-section" aria-labelledby="updates-title">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
                  <h3 id="updates-title" [style.color]="theme.colors().onBgPrimary" class="extended-info-title" style="margin: 0;"><img src="icons/nav/tea.svg" alt="" style="width: 1.4em; height: 1.4em; vertical-align: -0.3em; margin-right: 6px;">The Tea</h3>
                  <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">{{ updateEntries().length }} total</span>
                </div>

                <app-update-timeline [entries]="updateEntries()" [crushName]="getCrushDisplayName(c)" [canPost]="true" [isCrushOwner]="true"
                                     [sharedWith]="ownerSharedWithText(c)"
                                     [audience]="updateAudience(c)" [(draft)]="updateDraft"
                                     (share)="shareUpdate(c.id, $event)" (edit)="saveUpdateEdit($event.entry, $event.content)" (remove)="deleteNote($event)"></app-update-timeline>

                @if (privateNoteEntries().length > 0) {
                  <h4 [style.color]="theme.colors().textSecondary" class="private-notes-title">Private notes · only you</h4>
                  <div style="display: flex; flex-direction: column; gap: 10px;">
                    @for (entry of privateNoteEntries(); track entry.id) {
                      <ng-container *ngTemplateOutlet="noteItem; context: { $implicit: entry, label: 'note' }"></ng-container>
                    }
                  </div>
                }

                <p [style.color]="theme.colors().textSecondary" style="margin: 12px 0 0; font-size: var(--fs-label);">
                  Private thoughts about {{ getCrushDisplayName(c) }}?
                  <a [routerLink]="['/vault']" [queryParams]="{ crush: c.id }" [style.color]="theme.colors().onBgPrimary">Write in the Vault</a>, where nothing is ever shared.
                </p>

                <ng-template #noteItem let-entry let-label="label">
                  <div [style.border]="'1px solid ' + theme.colors().border"
                       [style.background-color]="theme.colors().bg"
                       style="padding: 12px; border-radius: 8px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px;">
                      <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">
                        {{ entry.timestamp | date:'MMM d, h:mm a' }}@if (entry.editedAt) { · edited }
                      </span>
                      <div class="note-actions">
                        <button type="button" (click)="startEditNote(entry)" [style.color]="theme.colors().text" [style.border]="'1px solid ' + theme.colors().border" class="note-icon-btn" [attr.aria-label]="'Edit ' + label" [attr.title]="'Edit ' + label"><app-icon name="pencil" /></button>
                        <button type="button" (click)="deleteNote(entry)" [style.color]="theme.colors().danger" [style.border]="'1px solid ' + theme.colors().danger" class="note-icon-btn" [attr.aria-label]="'Delete ' + label" [attr.title]="'Delete ' + label"><app-icon name="trash" /></button>
                      </div>
                    </div>
                    @if (editingNoteId() === entry.id) {
                      <textarea [(ngModel)]="noteDraft" rows="4" [attr.aria-label]="'Edit ' + label"
                                [style.background-color]="theme.colors().bgSecondary"
                                [style.border]="'1px solid ' + theme.colors().border"
                                [style.color]="theme.colors().text"
                                class="note-edit-textarea"></textarea>
                      <div class="note-edit-actions">
                        <button type="button" (click)="cancelEditNote()" class="action-btn-styled secondary">Cancel</button>
                        <button type="button" (click)="saveEditNote(entry)" class="action-btn-styled primary">Save</button>
                      </div>
                    } @else {
                      <p [style.color]="theme.colors().textSecondary" style="margin: 0; white-space: pre-wrap;">{{ entry.content }}</p>
                    }
                  </div>
                </ng-template>
              </section>
          </ng-template>

          <div [style.background-color]="theme.colors().bgSecondary"
               [style.border]="'1px solid ' + theme.colors().border"
               class="profile-header-card">
            <div class="profile-header-flex">
              <div class="profile-avatar-wrap">
                <app-crush-photo-gallery layout="hero" size="large" [crushId]="c.id" mode="owner" (editRequested)="editPhoto()" [nickname]="getCrushDisplayName(c)" [avatarUrl]="c.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=800&auto=format&fit=crop'" [sharedFriends]="friendsSharedWith(c)"></app-crush-photo-gallery>
              </div>
              <div class="profile-title-section">
                <div class="profile-name-row">
                  <h1 class="profile-name">{{ getCrushDisplayName(c) }}</h1>
                  @if (!isEditMode()) {
                    <div class="profile-quick-actions" aria-label="Crush actions">
                      <button type="button" (click)="toggleEditMode()" [style.color]="theme.colors().text" [style.border]="'1px solid ' + theme.colors().border" class="profile-quick-action" aria-label="Edit profile" title="Edit profile"><app-icon name="pencil" /></button>
                      <button type="button" (click)="openShareSelector(c.id)" [style.color]="theme.colors().primary" [style.border]="'1px solid ' + theme.colors().primary" class="profile-quick-action" aria-label="Share with a friend" title="Share"><app-icon name="share" /></button>
                      <!-- View as Friend: switch to the read-only preview of what friends you've shared with see -->
                      <button type="button" (click)="previewAsFriend.set(true)" [style.color]="theme.colors().text" [style.border]="'1px solid ' + theme.colors().border" class="profile-quick-action" aria-label="View as Friend" title="View as Friend"><app-icon name="eye" /></button>
                      <button type="button" (click)="toggleArchive(c)" [style.color]="theme.colors().text" [style.border]="'1px solid ' + theme.colors().border" class="profile-quick-action" [attr.aria-label]="c.status === statuses.Archived ? 'Restore from archive' : 'Archive'" [attr.title]="c.status === statuses.Archived ? 'Restore from archive' : 'Archive'"><app-icon [name]="c.status === statuses.Archived ? 'restore' : 'archive'" /></button>
                      <button type="button" (click)="deleteCrush(c.id)" [style.color]="theme.colors().danger" [style.border]="'1px solid ' + theme.colors().danger" class="profile-quick-action" aria-label="Delete crush" title="Delete"><app-icon name="trash" /></button>
                    </div>
                  }
                </div>

                @if (crushOtherName(c); as other) {
                  <p [style.color]="theme.colors().textSecondary" class="profile-other-name">{{ other }}</p>
                }
                @if (c.headline) {
                  <p class="profile-headline">{{ c.headline }}</p>
                }
                @if (crushSubtitle(c); as subtitle) {
                  <p [style.color]="theme.colors().onBgPrimary" class="profile-subtitle">{{ subtitle }}</p>
                }
                <div class="profile-rating-row" aria-label="Vibe rating">
                  <span class="profile-rating-stars" [style.color]="theme.colors().onBgAccent">
                    @for (star of [1,2,3,4,5]; track star) {
                      {{ (c.rating || 0) >= star ? '★' : '☆' }}
                    }
                  </span>
                  @if (parkedFeaturesEnabled && (c.redFlags || 0) > 0) {
                    <button type="button"
                            (click)="showRedFlagReason(c)"
                            [style.color]="theme.colors().danger"
                            [style.border]="'1px solid #ef4444'"
                            class="profile-pill red-flag-chip-button"
                            title="Red flag logged">
                      🚩 Red flag
                    </button>
                  } @else if (parkedFeaturesEnabled) {
                    <span [style.color]="'#22c55e'"
                          [style.border]="'1px solid #22c55e'"
                          class="profile-pill"
                          title="No red flags">
                      ⚑ No flags
                    </span>
                  }
                </div>

                <div class="profile-status-row">
                  @if (!statusQuickEditOpen()) {
                    <button type="button"
                            (click)="openQuickStatusEditor(c)"
                            [style.color]="theme.colors().onBgPrimary"
                            [style.border]="'1px solid ' + theme.colors().primary"
                            [style.background-color]="'color-mix(in srgb, ' + theme.colors().primary + ' 16%, transparent)'"
                            class="profile-pill profile-pill--status status-chip-button">
                      Status: {{ statusLabel(c.status || statuses.Undefined) }}
                    </button>
                  } @else {
                    <div class="status-quick-edit">
                      <app-select class="status-quick-select" inline compact ariaLabel="Status"
                                  [options]="statusSelectOptions" [value]="quickStatusDraft() || c.status || statuses.Undefined"
                                  (valueChange)="beginQuickStatusChange(c.id, $any($event))"></app-select>
                      <button type="button"
                              (click)="closeQuickStatusEditor()"
                              [style.border]="'1px solid ' + theme.colors().border"
                              [style.color]="theme.colors().textSecondary"
                              class="status-chip-button status-chip-button--ghost">
                        Cancel
                      </button>
                    </div>
                  }
                </div>

                @if ((c.relationshipLabels || []).length > 0) {
                  <!-- The Feels: outlined and dashed so they never read as the Status (DEX-46) -->
                  <div class="profile-labels-row" role="group" aria-label="The Feels">
                    <span [style.color]="theme.colors().textSecondary" class="profile-feels-title">The Feels</span>
                    @for (label of c.relationshipLabels || []; track label) {
                      <span [style.color]="theme.colors().text"
                            [style.border]="'1px dashed ' + theme.colors().border"
                            class="profile-pill profile-relationship-labels">
                        <span aria-hidden="true">💭</span> {{ label }}
                      </span>
                    }
                  </div>
                }
                @if (!feedFirst()) {
                  <ng-container *ngTemplateOutlet="crushDetails"></ng-container>
                }
              </div>
            </div>

            @if (feedFirst() && !isEditMode()) {
              <div [style.background-color]="theme.colors().bgSecondary"
                   [style.border]="'1px solid ' + theme.colors().border"
                   class="info-section-card feed-first-card">
                <ng-container *ngTemplateOutlet="updatesFeed"></ng-container>
              </div>
              @if (crushKeyDetails(c).length || c.bio || hasOwnerMoreDetails()) {
              <div [style.background-color]="theme.colors().bgSecondary"
                   [style.border]="'1px solid ' + theme.colors().border"
                   class="info-section-card feed-first-card feed-first-details">
                <h2 [style.color]="theme.colors().onBgPrimary" class="info-title">Details</h2>
                <ng-container *ngTemplateOutlet="crushDetails"></ng-container>
              </div>
              }
            }

            <!-- Bottom action row: only parked features live here now (View as Friend moved to the top icon row) -->
            @if (!isEditMode() && parkedFeaturesEnabled) {
              <div class="action-buttons-grid">
                @if (parkedFeaturesEnabled) {
                  @if (gate.canUseSafetyCheck()) {
                    <button (click)="toggleSafetySetup()" class="action-btn-styled safety">
                      {{ showSafetySetup() ? 'Hide Safety Check' : '🛡️ Safety Check' }}
                    </button>
                  } @else {
                    <button (click)="showSafetyUpgrade.set(!showSafetyUpgrade())" class="action-btn-styled safety">
                      🛡️ Safety Check · Premium
                    </button>
                  }
                }

                @if (parkedFeaturesEnabled) {
                  @if ((c.redFlags || 0) > 0) {
                    <button (click)="removeRedFlag(c.id)" class="action-btn-styled danger">🧹 Remove Red Flag</button>
                  } @else {
                    <button (click)="logRedFlag(c.id)" class="action-btn-styled danger">🚩 Red Flag</button>
                  }
                }
              </div>
            }

            @if (parkedFeaturesEnabled && !isEditMode() && showSafetyUpgrade() && !gate.canUseSafetyCheck()) {
              <div style="margin-top: 14px;">
                <app-upgrade-prompt feature="safetyCheck"></app-upgrade-prompt>
              </div>
            }

            @if (parkedFeaturesEnabled && !isEditMode() && showSafetySetup() && gate.canUseSafetyCheck()) {
              <div [style.border]="'1px solid ' + theme.colors().border"
                   [style.background-color]="theme.colors().bg"
                   style="margin-top: 14px; border-radius: 10px; padding: 12px;">
                <h3 [style.color]="theme.colors().onBgPrimary" style="margin: 0 0 8px 0; font-size: 1rem;">Safety Check-In Setup</h3>

                <div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 10px;">
                  <label [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">Check-in interval</label>
                  <app-select inline compact ariaLabel="Check-in length" [options]="safetyDurationSelectOptions" [ngModel]="safetyDurationMinutes()" (ngModelChange)="setSafetyDuration($event)"></app-select>
                  <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">
                    We’ll pop a halfway check-in prompt automatically.
                  </span>
                </div>

                <p [style.color]="theme.colors().textSecondary" style="margin: 0 0 8px 0; font-size: var(--fs-label);">Share with trusted friends:</p>
                <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                  @for (friend of friends(); track friend.id) {
                    <button (click)="toggleSafetyContact(friend.id)"
                            [style.background-color]="isSafetyContact(friend.id) ? theme.colors().primary : 'transparent'"
                            [style.color]="isSafetyContact(friend.id) ? 'white' : theme.colors().text"
                            [style.border]="'1px solid ' + (isSafetyContact(friend.id) ? theme.colors().primary : theme.colors().border)"
                            style="padding: 5px 10px; border-radius: 999px; cursor: pointer; font-size: var(--fs-btn);">
                      {{ isSafetyContact(friend.id) ? '✓ ' : '' }}{{ friend | personName }}
                    </button>
                  } @empty {
                    <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">No friends found. Add friends first.</span>
                  }
                </div>

                <div style="margin-top: 10px;">
                  <button (click)="startSafetyCheck(c.id)"
                          [style.background-color]="theme.colors().primary"
                          class="action-btn-styled safety">
                    {{ safetyState() === 'Sent' ? 'Restart Safety Check' : '🔒 Start Safety Check' }}
                  </button>
                </div>
              </div>
            }
          </div>

          <!-- A friend weighed in: the reveal -->
          @if (revealVote(); as vote) {
            <div class="compat-reveal-backdrop" (click)="closeReveal(c.id)">
              <div class="compat-reveal" role="dialog" aria-modal="true" aria-labelledby="compat-reveal-title" appFocusTrap (escaped)="closeReveal(c.id)" (click)="$event.stopPropagation()"
                   [style.background-color]="theme.colors().bg" [style.border]="'1px solid ' + theme.colors().border" [style.color]="theme.colors().text">
                <div class="compat-reveal-burst" aria-hidden="true">
                  @for (piece of burstPieces; track piece) { <span class="compat-reveal-piece" [style.--i]="piece"></span> }
                </div>
                <p [style.color]="theme.colors().textSecondary" class="compat-reveal-eyebrow">{{ revealIsFirst() ? "Your first friends' read" : 'A friend weighed in' }}</p>
                <h2 id="compat-reveal-title" class="compat-reveal-title">{{ (vote | personName) }} weighed in on {{ getCrushDisplayName(c) }}</h2>
                <div class="compat-reveal-score" aria-live="polite">
                  <span class="compat-reveal-number">{{ revealShown() }}%</span>
                  <span class="compat-reveal-zone">{{ compatLabel(vote.score) }}</span>
                </div>
                @if (vote.note) { <p class="compat-reveal-note">“{{ vote.note }}”</p> }
                @if (revealGap(c, vote)) { <p [style.color]="theme.colors().textSecondary" class="compat-reveal-gap">{{ revealGap(c, vote) }}</p> }
                <button type="button" (click)="closeReveal(c.id)" [style.background-color]="theme.colors().primary" class="compat-reveal-btn">{{ revealQueue().length > 1 ? 'Next' : 'Nice' }}</button>
              </div>
            </div>
          }

          <!-- Vibe Check Banner -->
          @if (showVibeBanner()) {
            <div [style.background]="'linear-gradient(135deg, ' + theme.colors().primary + '18, ' + theme.colors().accent + '18)'"
                 [style.border]="'1px solid ' + theme.colors().primary + '40'"
                 class="vibe-banner">
              <div class="vibe-banner-content">
                <span class="vibe-banner-emoji">✨</span>
                <div class="vibe-banner-text">
                  <span [style.color]="theme.colors().text" class="vibe-banner-title">How's the vibe with {{ c.nickname }}?</span>
                  <span [style.color]="theme.colors().textSecondary" class="vibe-banner-sub">Tap a star to log today's vibe</span>
                </div>
                <div class="vibe-banner-stars">
                  @for (star of [1,2,3,4,5]; track star) {
                    <button (click)="logVibeInline(c.id, star)"
                            [style.color]="theme.colors().onBgAccent"
                            class="vibe-banner-star"
                            [attr.aria-label]="'Log vibe ' + star + ' stars'">★</button>
                  }
                </div>
              </div>
              <button (click)="dismissVibePrompt(c.id)"
                      [style.color]="theme.colors().textSecondary"
                      class="vibe-banner-dismiss"
                      aria-label="Dismiss">✕</button>
            </div>
          }

          <!-- Compatibility check-in: once a week, "still feeling the same?" -->
          @if (showCompatCheckIn() && c.compatibility?.score != null) {
            <div [style.background]="'linear-gradient(135deg, ' + theme.colors().primary + '18, ' + theme.colors().accent + '18)'"
                 [style.border]="'1px solid ' + theme.colors().primary + '40'"
                 class="vibe-banner compat-checkin" role="region" aria-label="Compatibility check-in">
              <div class="compat-checkin-body">
                <div class="vibe-banner-content">
                  <span class="vibe-banner-emoji" aria-hidden="true">💞</span>
                  <div class="vibe-banner-text">
                    <span [style.color]="theme.colors().text" class="vibe-banner-title">Still {{ c.compatibility!.score }}% {{ compatLabel(c.compatibility!.score) }} with {{ getCrushDisplayName(c) }}?</span>
                    <span [style.color]="theme.colors().textSecondary" class="vibe-banner-sub">It's been {{ compatDaysSince(c) }} days. Has anything changed?</span>
                  </div>
                </div>
                <div class="compat-checkin-meter">
                  <span aria-hidden="true">🧊</span>
                  <input type="range" min="0" max="100" step="1" [value]="checkInScore() ?? c.compatibility!.score" (input)="setCheckInScore($event)"
                         [attr.aria-valuetext]="compatLabel(checkInScore() ?? c.compatibility!.score) + ', ' + (checkInScore() ?? c.compatibility!.score) + ' out of 100'"
                         aria-label="How compatible do you feel now?" class="compat-vote-range" [style.--compat-color]="theme.colors().primary">
                  <span aria-hidden="true">🔥</span>
                  <span class="compat-checkin-readout" aria-live="polite">{{ checkInScore() ?? c.compatibility!.score }}% {{ compatLabel(checkInScore() ?? c.compatibility!.score) }}</span>
                </div>
                <div class="compat-checkin-actions">
                  <button type="button" (click)="snoozeCompatCheckIn(c.id)" class="action-btn-styled secondary">Same as before</button>
                  <button type="button" (click)="saveCompatCheckIn(c)" [disabled]="checkInScore() === null || checkInScore() === c.compatibility!.score" class="action-btn-styled primary">Update my read</button>
                </div>
              </div>
              <button (click)="snoozeCompatCheckIn(c.id)"
                      [style.color]="theme.colors().textSecondary"
                      class="vibe-banner-dismiss"
                      aria-label="Dismiss for now">✕</button>
            </div>
          }

          @if (showShareSelector()) {
            <div class="selector-overlay" (click)="closeShareSelector()">
              <div class="selector-card" role="dialog" aria-modal="true" aria-labelledby="share-selector-title" appFocusTrap (escaped)="closeShareSelector()" [style.background-color]="theme.colors().bg" [style.border]="'1px solid ' + theme.colors().border" (click)="$event.stopPropagation()">
                <div class="selector-header">
                  <h3 id="share-selector-title">Share with a Friend</h3>
                  <div style="display: flex; gap: 8px; align-items: center;">
                    <button class="action-btn-styled secondary" style="padding: 6px 10px;" (click)="toggleSelectAllShareFriends()">
                      {{ areAllShareFriendsSelected() ? 'Deselect All' : 'Select All' }}
                    </button>
                    <button class="close-btn" (click)="closeShareSelector()" aria-label="Close">✕</button>
                  </div>
                </div>
                <div class="friend-list-scroll">
                  @for (friend of friends(); track friend.id) {
                    <button type="button" class="friend-item" (click)="toggleShareFriend(friend.id)" [attr.aria-pressed]="isShareFriendSelected(friend.id)" [style.border-bottom]="'1px solid ' + theme.colors().border">
                      <img [src]="friend.avatarUrl || 'https://i.pravatar.cc/150?u=' + friend.id" [alt]="friend | personName" class="friend-avatar">
                      <div class="friend-info">
                        <span class="friend-name">{{ friend | personName }}</span>
                        <span class="friend-status" [style.color]="isShareFriendSelected(friend.id) ? theme.colors().primary : theme.colors().textSecondary">
                          {{ isShareFriendSelected(friend.id) ? '✓ Selected' : 'Tap to select' }}
                        </span>
                      </div>
                    </button>
                  } @empty {
                    <div class="empty-state">
                      <p>No friends found.</p>
                      <a routerLink="/friends" (click)="closeShareSelector()" [style.color]="theme.colors().onBgPrimary">Add friends</a>
                    </div>
                  }
                </div>
                <div style="display: flex; justify-content: flex-end; gap: 8px; padding-top: 12px; margin-top: 12px; border-top: 1px solid;" [style.border-color]="theme.colors().border">
                  <button class="action-btn-styled secondary" (click)="closeShareSelector()">Cancel</button>
                  <button class="action-btn-styled primary" (click)="confirmShareSelected(c.id)">
                    Share with Selected
                  </button>
                </div>
              </div>
            </div>
          }

          @if (showStatusVisibilityModal()) {
            <div class="selector-overlay" (click)="cancelQuickStatusChange()">
              <div class="selector-card status-visibility-card"
                   role="dialog" aria-modal="true" aria-labelledby="status-share-title" appFocusTrap (escaped)="cancelQuickStatusChange()"
                   [style.background-color]="theme.colors().bg"
                   [style.border]="'1px solid ' + theme.colors().border"
                   (click)="$event.stopPropagation()">
                <div class="selector-header">
                  <h3 id="status-share-title">Share this update with more friends?</h3>
                  <button class="close-btn" (click)="cancelQuickStatusChange()" aria-label="Close">✕</button>
                </div>

                <div class="status-visibility-body">
                  <p [style.color]="theme.colors().textSecondary" class="status-visibility-description">
                    Friends who already see this crush will see the new <strong>{{ pendingStatusValue() || quickStatusDraft() }}</strong> status. Pick anyone else you'd like to add.
                  </p>

                  <div class="status-visibility-options">
                    <button type="button"
                            (click)="setStatusVisibilityMode('private')"
                            [style.border]="'1px solid ' + (statusVisibilityMode() === 'private' ? theme.colors().primary : theme.colors().border)"
                            [style.background-color]="statusVisibilityMode() === 'private' ? theme.colors().primary + '14' : theme.colors().bgSecondary"
                            class="status-visibility-option">
                      <span class="status-visibility-option__title">
                        Keep current sharing
                        <span class="status-visibility-info"
                              title="Nobody new is added unless you pick them below."
                              aria-label="Nobody new is added unless you pick them below.">ℹ</span>
                      </span>
                      <span [style.color]="theme.colors().textSecondary" class="status-visibility-option__copy">
                        Same friends as today, plus anyone you pick below.
                      </span>
                    </button>

                    <button type="button"
                            (click)="setStatusVisibilityMode('public')"
                            [style.border]="'1px solid ' + (statusVisibilityMode() === 'public' ? theme.colors().primary : theme.colors().border)"
                            [style.background-color]="statusVisibilityMode() === 'public' ? theme.colors().primary + '14' : theme.colors().bgSecondary"
                            class="status-visibility-option">
                      <span class="status-visibility-option__title">
                        Everyone
                        <span class="status-visibility-info"
                              title="Shares this crush with every friend in your list."
                              aria-label="Shares this crush with every friend in your list.">ℹ</span>
                      </span>
                      <span [style.color]="theme.colors().textSecondary" class="status-visibility-option__copy">
                        Share this crush with all of your friends.
                      </span>
                    </button>
                  </div>

                  @if (statusVisibilityMode() === 'private') {
                    <div class="status-visibility-private">
                      <div class="status-visibility-private__header">
                        <p class="status-visibility-private__title">Add friends</p>
                        @if (friends().length > 0) {
                          <button class="action-btn-styled secondary"
                                  style="padding: 6px 10px;"
                                  (click)="toggleAllPendingVisibilityFriends()">
                            {{ areAllPendingVisibilityFriendsSelected() ? 'Deselect All' : 'Select All' }}
                          </button>
                        }
                      </div>

                      @if (friends().length > 0) {
                        <div class="friend-list-scroll status-visibility-private__friends">
                          @for (friend of friends(); track friend.id) {
                            <button type="button" class="friend-item"
                                 (click)="togglePendingVisibilityFriend(friend.id)" [attr.aria-pressed]="isPendingVisibilityFriendSelected(friend.id)" [disabled]="isAlreadySharedWith(friend.id)"
                                 [style.border-bottom]="'1px solid ' + theme.colors().border">
                              <img [src]="friend.avatarUrl || 'https://i.pravatar.cc/150?u=' + friend.id"
                                   [alt]="friend | personName"
                                   class="friend-avatar">
                              <div class="friend-info">
                                <span class="friend-name">{{ friend | personName }}</span>
                                <span class="friend-status"
                                      [style.color]="isPendingVisibilityFriendSelected(friend.id) ? theme.colors().primary : theme.colors().textSecondary">
                                  {{ isAlreadySharedWith(friend.id) ? '✓ Already shared' : (isPendingVisibilityFriendSelected(friend.id) ? '✓ Will be added' : 'Tap to add') }}
                                </span>
                              </div>
                            </button>
                          }
                        </div>
                      } @else {
                        <p [style.color]="theme.colors().textSecondary" class="status-visibility-empty">
                          No friends yet. Add friends to share this crush with them.
                        </p>
                      }
                    </div>
                  }
                </div>

                <div class="status-visibility-actions"
                     [style.border-top]="'1px solid ' + theme.colors().border">
                  <button class="action-btn-styled secondary" (click)="cancelQuickStatusChange()">Cancel</button>
                  <button class="action-btn-styled primary" (click)="confirmQuickStatusChange()">Save Status</button>
                </div>
              </div>
            </div>
          }

          @if (isEditMode()) {
            <div [style.background-color]="theme.colors().bgSecondary"
                 [style.border]="'1px solid ' + theme.colors().border"
                 class="info-section-card edit-form">
              <h2 [style.color]="theme.colors().onBgPrimary" class="info-title">Edit Details</h2>

              <app-crush-form [form]="editForm" allowPhotos [existingPhotoCount]="c.photoCount || 0"></app-crush-form>

              <div class="edit-actions-footer">
                <button (click)="saveEdit(c.id)" class="action-btn-styled primary">Save Changes</button>
                <button (click)="toggleEditMode()" class="action-btn-styled secondary">Cancel</button>
              </div>

            </div>
          } @else {
            <div [style.background-color]="theme.colors().bgSecondary"
                 [style.border]="'1px solid ' + theme.colors().border"
                 class="info-section-card">
              <h2 [style.color]="theme.colors().onBgPrimary" class="info-title">Info</h2>
              @if (c.memorableMoments) {
                <div class="extended-info-section">
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
                    <h3 [style.color]="theme.colors().onBgPrimary" class="extended-info-title" style="margin: 0;">Memorable Moments</h3>
                    <button type="button" (click)="momentsExpanded.set(!momentsExpanded())" [attr.aria-expanded]="momentsExpanded()" aria-controls="memorable-moments" class="action-btn-styled secondary compat-toggle">{{ momentsExpanded() ? 'Hide ▲' : 'Show ▼' }}</button>
                  </div>
                  @if (momentsExpanded()) {
                    <p id="memorable-moments" [style.color]="theme.colors().textSecondary" class="extended-info-text">{{ c.memorableMoments }}</p>
                  }
                </div>
              }

              @if (parkedFeaturesEnabled && redFlagEntries().length > 0) {
                <div class="extended-info-section">
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
                    <h3 [style.color]="theme.colors().danger" class="extended-info-title" style="margin: 0;">🚩 Red Flag Entries</h3>
                    <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">{{ redFlagEntries().length }} total</span>
                  </div>

                  <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 12px;">
                    @for (entry of redFlagEntries(); track entry.id) {
                      <div [style.border]="'1px solid #ef4444'"
                           [style.background-color]="theme.colors().bg"
                           style="padding: 12px; border-radius: 8px;">
                        <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px;">
                          <span [style.color]="theme.colors().danger" style="font-size: var(--fs-label); font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">
                            🚩 Red Flag
                          </span>
                          <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">
                            {{ entry.timestamp | date:'MMM d, h:mm a' }}
                          </span>
                        </div>
                        <p [style.color]="theme.colors().textSecondary" style="margin: 0; white-space: pre-wrap;">{{ entry.content }}</p>
                      </div>
                    }
                  </div>
                </div>
              }

              @if (!feedFirst()) {
                <ng-container *ngTemplateOutlet="updatesFeed"></ng-container>
              }

              <!-- Vibe Tracker -->
              <div [style.background-color]="theme.colors().bgSecondary"
                   [style.border]="'1px solid ' + theme.colors().border"
                   class="extended-info-section vibe-tracker-section">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                  <h3 [style.color]="theme.colors().onBgPrimary" class="extended-info-title" style="margin: 0;">✨ Vibe Tracker</h3>
                  <div style="display: flex; align-items: center; gap: 8px;">
                    <span [style.color]="theme.colors().textSecondary" style="font-size: var(--fs-label);">Ask me</span>
                    <app-select inline compact ariaLabel="How often to ask about the vibe" [options]="vibePromptSelectOptions" [ngModel]="vibePromptFrequencyHours()" (ngModelChange)="setVibePromptFrequency($event)"></app-select>
                  </div>
                </div>

                <div class="vibe-log-row">
                  <span [style.color]="theme.colors().textSecondary" class="vibe-log-label">How's the vibe today?</span>
                  <div class="vibe-stars-row">
                    @for (star of [1,2,3,4,5]; track star) {
                      <button (click)="logVibeInline(c.id, star)"
                              [style.color]="pendingVibe() >= star ? theme.colors().accent : theme.colors().border"
                              (mouseenter)="pendingVibe.set(star)"
                              (mouseleave)="pendingVibe.set(0)"
                              class="vibe-star-btn"
                              [attr.aria-label]="'Log vibe ' + star + ' stars'">★</button>
                    }
                  </div>
                </div>

                @if (c.vibeHistory && c.vibeHistory.length > 0) {
                  <div class="vibe-history">
                    <span [style.color]="theme.colors().textSecondary" class="vibe-history-label">Vibe History</span>
                    <div class="vibe-history-list">
                      @for (v of c.vibeHistory.slice().reverse(); track $index) {
                        <div class="vibe-history-row">
                          <span [style.color]="theme.colors().textSecondary" class="vibe-entry-num">#{{ c.vibeHistory.length - $index }}</span>
                          <span [style.color]="theme.colors().onBgAccent" class="vibe-entry-stars">
                            @for (star of [1,2,3,4,5]; track star) {
                              {{ v >= star ? '★' : '☆' }}
                            }
                          </span>
                        </div>
                      }
                    </div>
                  </div>
                }
              </div>

              <!-- Compatibility Check: sits above Social Connections and starts collapsed (DEX-7) -->
              <div class="extended-info-section compat-section">
                <div class="compat-head">
                  <h3 [style.color]="theme.colors().onBgPrimary" class="extended-info-title" id="compat-title">💞 Compatibility</h3>
                  <button type="button" (click)="toggleCompat()" [attr.aria-expanded]="compatExpanded()" aria-controls="compat-panel" class="action-btn-styled secondary compat-toggle">{{ compatExpanded() ? 'Hide ▲' : 'Show ▼' }}</button>
                </div>
                @if (compatExpanded()) {
                  <div id="compat-panel" class="compat-panel">
                    <div class="compat-panel-actions">
                      <button type="button" (click)="editCompatibility()" class="action-btn-styled secondary">{{ c.compatibility?.score != null ? 'Update' : 'Add your read' }}</button>
                    </div>
                    <div class="compat-block">
                      <p [style.color]="theme.colors().textSecondary" class="compat-eyebrow">Your read</p>
                      @if (c.compatibility?.score != null) {
                        <div class="compat-meter" role="img" [attr.aria-label]="'Your read: ' + c.compatibility!.score + ' percent, ' + compatLabel(c.compatibility!.score)">
                          <div class="compat-track"><span class="compat-marker" [style.left]="c.compatibility!.score + '%'" [style.border-color]="theme.colors().primary"></span></div>
                          <div class="compat-readout"><span class="compat-score">{{ c.compatibility!.score }}%</span> <span class="compat-zone">{{ compatLabel(c.compatibility!.score) }}</span></div>
                        </div>
                        @if (c.compatibility!.factors.length) {
                          <div class="compat-chips">
                            @for (factor of c.compatibility!.factors; track factor) {
                              <span [style.border]="'1px solid ' + theme.colors().border" class="compat-chip">{{ factor }}</span>
                            }
                          </div>
                        }
                        @if (c.compatibility!.note) { <p class="compat-note">“{{ c.compatibility!.note }}”</p> }
                        @if (c.compatibility!.pause) { <p [style.color]="theme.colors().textSecondary" class="compat-pause">⚠︎ Giving you pause: {{ c.compatibility!.pause }}</p> }
                      } @else {
                        <p [style.color]="theme.colors().textSecondary" class="compat-empty">Not rated yet. Slide the meter in Edit Profile to say how compatible you feel.</p>
                      }
                    </div>

                    <div class="compat-block">
                      <p [style.color]="theme.colors().textSecondary" class="compat-eyebrow">Friends' read</p>
                      @if (friendsReadFor(c); as fr) {
                        <div class="compat-meter" role="img" [attr.aria-label]="'Friends read: ' + fr.average + ' percent from ' + fr.count + (fr.count === 1 ? ' friend' : ' friends')">
                          <div class="compat-track"><span class="compat-marker compat-marker--friends" [style.left]="fr.average + '%'" [style.border-color]="theme.colors().accent"></span></div>
                          <div class="compat-readout"><span class="compat-score">{{ fr.average }}%</span> <span class="compat-zone">{{ compatLabel(fr.average) }} · {{ fr.count }} {{ fr.count === 1 ? 'friend' : 'friends' }}</span></div>
                        </div>
                        @if (gapLine(c)) { <p class="compat-gap">{{ gapLine(c) }}</p> }
                        <ul class="compat-votes">
                          @for (vote of c.friendCompatibility || []; track vote.userId) {
                            <li class="compat-vote" [style.border]="'1px solid ' + theme.colors().border">
                              <img [src]="vote.avatarUrl || 'https://i.pravatar.cc/150?u=' + vote.userId" [alt]="vote | personName" class="compat-vote-avatar">
                              <span class="compat-vote-body"><strong>{{ (vote | personName) }}</strong> · {{ vote.score }}% {{ compatLabel(vote.score) }}@if (vote.note) { <span [style.color]="theme.colors().textSecondary"> — “{{ vote.note }}”</span> }</span>
                            </li>
                          }
                        </ul>
                      } @else {
                        <p [style.color]="theme.colors().textSecondary" class="compat-empty">No friends have weighed in yet. Friends you share {{ getCrushDisplayName(c) }} with can rate from their side.</p>
                      }
                    </div>

                    @if ((c.compatibilityHistory || []).length > 1) {
                      <div class="compat-block">
                        <p [style.color]="theme.colors().textSecondary" class="compat-eyebrow">Over time <span class="compat-trend">{{ compatTrend(c) }}</span></p>
                        <ul class="compat-history">
                          @for (point of historyFor(c); track point.at) {
                            <li class="compat-history-row"><span [style.color]="theme.colors().textSecondary" class="compat-history-date">{{ point.at | date:'MMM d' }}</span> <strong>{{ point.score }}%</strong> <span>{{ compatLabel(point.score) }}</span></li>
                          }
                        </ul>
                      </div>
                    }
                  </div>
                } @else {
                  <p [style.color]="theme.colors().textSecondary" class="compat-summary">{{ compatSummary(c) }}</p>
                }
              </div>

              <div class="social-links-section">
                <h3 [style.color]="theme.colors().onBgPrimary" class="extended-info-title">Social Connections</h3>
                <div class="social-icons-grid">
                  @if (c.social?.snapchat) { <div class="social-icon-item" title="Snapchat">👻 <span>Snapchat</span></div> }
                  @if (c.social?.whatsapp) { <div class="social-icon-item" title="WhatsApp">💬 <span>WhatsApp</span></div> }
                  @if (c.social?.twitter) { <div class="social-icon-item" title="Twitter">🐦 <span>Twitter</span></div> }
                  @if (c.social?.facebook) { <div class="social-icon-item" title="Facebook">📘 <span>Facebook</span></div> }
                  @if (c.social?.instagram) { <div class="social-icon-item" title="Instagram">📸 <span>Instagram</span></div> }
                </div>
              </div>
            </div>
          }
        </div>
      } @else if (friendCrushLoading()) {
        <div style="padding: 48px; text-align: center;">
          <p [style.color]="theme.colors().textSecondary">Loading shared crush…</p>
        </div>
      } @else if (friendCrushError()) {
        <div style="padding: 48px; text-align: center;">
          <p [style.color]="theme.colors().text" style="font-weight: 700; margin-bottom: 8px;">Couldn't load this crush.</p>
          <p [style.color]="theme.colors().textSecondary" style="margin-bottom: 18px;">
            Check your connection and try again. It's still shared with you.
          </p>
          <button type="button" (click)="loadFriendCrushIfNeeded()" [style.background-color]="theme.colors().primary" class="action-btn-styled" style="color: #fff; display: inline-flex; width: auto; padding: 10px 22px; border: none; border-radius: 999px;">Try again</button>
        </div>
      } @else if (friendCrushNotFound()) {
        <div style="padding: 48px; text-align: center;">
          <p [style.color]="theme.colors().text" style="font-weight: 700; margin-bottom: 8px;">This crush isn't available.</p>
          <p [style.color]="theme.colors().textSecondary" style="margin-bottom: 18px;">
            It may have been removed, or it's no longer shared with you.
          </p>
          <a routerLink="/feed" [style.background-color]="theme.colors().primary" class="action-btn-styled" style="color: #fff; display: inline-flex; width: auto; padding: 10px 22px; border: none; border-radius: 999px;">Back to Tea</a>
        </div>
      }
    </div>
  `
})
export class ProfileDetailComponent implements OnDestroy {
  readonly todayDate = new Date().toISOString().slice(0, 10);
  private route = inject(ActivatedRoute);
  private dataService = inject(DataService);
  private messaging = inject(MessagingService);
  public theme = inject(ThemeService);
  public security = inject(SecurityService);
  public subscription = inject(SubscriptionService);
  public gate = inject(FeatureGateService);
  showSafetyUpgrade = signal(false);
  public modal = inject(ModalService);
  private avatarRenderer = inject(AvatarRenderService);
  private friendsApi = inject(FriendsApiService);
  private router = inject(Router);

  crushId = signal<string | null>(null);
  friendCrush = signal<CrushProfile | null>(null);

  // ---------- Compatibility Check ----------
  /** Weekly check-in: shown when your read is 7+ days old and you haven't snoozed it this week. */
  private static readonly COMPAT_CHECKIN_MS = 7 * 24 * 60 * 60 * 1000;
  compatSnoozedAt = signal(0);
  checkInScore = signal<number | null>(null);
  showCompatCheckIn = computed(() => {
    const c = this.crush();
    if (!c || this.isReadOnlyFriendView() || this.previewAsFriend() || this.isEditMode() || c.compatibility?.score == null) return false;
    const updated = c.compatibility.updatedAt ? new Date(c.compatibility.updatedAt).getTime() : 0;
    const last = Math.max(updated, this.compatSnoozedAt());
    return Date.now() - last >= ProfileDetailComponent.COMPAT_CHECKIN_MS;
  });
  compatDaysSince(crush: CrushProfile): number {
    const updated = crush.compatibility?.updatedAt ? new Date(crush.compatibility.updatedAt).getTime() : 0;
    const last = Math.max(updated, this.compatSnoozedAt());
    return last ? Math.max(1, Math.floor((Date.now() - last) / (24 * 60 * 60 * 1000))) : 7;
  }
  setCheckInScore(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.checkInScore.set(Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null);
  }
  snoozeCompatCheckIn(crushId: string): void {
    const now = Date.now();
    localStorage.setItem(`compat_checked_${crushId}`, String(now));
    this.compatSnoozedAt.set(now);
    this.checkInScore.set(null);
  }
  saveCompatCheckIn(crush: CrushProfile): void {
    const score = this.checkInScore();
    if (score === null || !crush.compatibility) return;
    const compatibility = { ...crush.compatibility, score, updatedAt: new Date().toISOString() };
    this.dataService.updateCrush({ ...crush, compatibility }, { fields: ['compatibility'] });
    this.snoozeCompatCheckIn(crush.id);
    this.modal.show(`Updated: ${score}% ${compatibilityLabel(score)}.`);
  }

  /** The reveal when a friend weighs in: every vote you haven't seen yet, shown one at a time. */
  readonly burstPieces = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  private seenVoteKeys = signal<Set<string>>(new Set());
  private seenVotesLoadedFor = '';
  revealQueue = signal<FriendCompatibilityVote[]>([]);
  revealVote = computed(() => this.revealQueue()[0] || null);
  revealIsFirst = signal(false);
  revealShown = signal(0);
  private revealTimer: ReturnType<typeof setInterval> | null = null;
  private readonly watchVotes = effect(() => {
    const c = this.crush();
    if (!c || this.isReadOnlyFriendView() || this.previewAsFriend()) return;
    const votes = c.friendCompatibility || [];
    const seen = this.seenVoteKeys();
    const loadedFor = untracked(() => this.seenVotesLoadedFor);
    if (loadedFor !== c.id) return;
    const fresh = votes.filter((vote) => !seen.has(this.voteKey(vote)));
    untracked(() => {
      if (fresh.length === 0 || this.revealQueue().length > 0) return;
      this.revealIsFirst.set(votes.length === fresh.length);
      this.revealQueue.set(fresh);
      this.startRevealCount(fresh[0].score);
    });
  });
  private voteKey(vote: FriendCompatibilityVote): string { return `${vote.userId}|${vote.score}|${vote.note || ''}`; }
  private loadSeenVotes(crushId: string): void {
    try {
      const raw = JSON.parse(localStorage.getItem(`compat_seen_${crushId}`) || '[]');
      this.seenVoteKeys.set(new Set(Array.isArray(raw) ? raw : []));
    } catch { this.seenVoteKeys.set(new Set()); }
    this.seenVotesLoadedFor = crushId;
    this.revealQueue.set([]);
  }
  private startRevealCount(target: number): void {
    if (this.revealTimer) clearInterval(this.revealTimer);
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { this.revealShown.set(target); return; }
    this.revealShown.set(0);
    const start = performance.now();
    this.revealTimer = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / 900);
      const eased = 1 - Math.pow(1 - t, 3);
      this.revealShown.set(Math.round(target * eased));
      if (t >= 1 && this.revealTimer) { clearInterval(this.revealTimer); this.revealTimer = null; }
    }, 30);
  }
  revealGap(crush: CrushProfile, vote: FriendCompatibilityVote): string {
    const mine = crush.compatibility?.score;
    if (mine === null || mine === undefined) return 'Add your own read to compare.';
    const diff = vote.score - mine;
    if (Math.abs(diff) <= 5) return `${personName(vote, 'They')} and you see it the same way 🤝`;
    return diff > 0 ? `${diff} points more optimistic than you 👀` : `${-diff} points below your read 😌`;
  }
  closeReveal(crushId: string): void {
    const [current, ...rest] = this.revealQueue();
    if (current) {
      const seen = new Set(this.seenVoteKeys()); seen.add(this.voteKey(current));
      this.seenVoteKeys.set(seen);
      try { localStorage.setItem(`compat_seen_${crushId}`, JSON.stringify([...seen])); } catch { /* ignore */ }
    }
    this.revealQueue.set(rest);
    if (rest[0]) { this.revealIsFirst.set(false); this.startRevealCount(rest[0].score); }
    else this.compatExpanded.set(true); // the friend's read they just saw is in the section below
  }

  compatLabel(score: number | null | undefined): string { return compatibilityLabel(score); }
  compatZoneOf(score: number | null | undefined) { return compatibilityZone(score); }
  friendsReadFor(crush: CrushProfile) { return friendsRead(crush.friendCompatibility); }
  gapLine(crush: CrushProfile): string { return readGap(crush.compatibility?.score ?? null, friendsRead(crush.friendCompatibility)); }
  compatTrend(crush: CrushProfile): string { return compatibilityTrend(crush.compatibilityHistory); }
  historyFor(crush: CrushProfile) { return [...(crush.compatibilityHistory || [])].reverse().slice(0, 8); }
  /** Tap on the profile picture: Edit Profile, scrolled to the photo picker (change, re-crop, resize). */
  editPhoto(): void {
    if (!this.isEditMode()) this.toggleEditMode();
    setTimeout(() => {
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.querySelector('app-avatar-picker')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }, 80);
  }

  /** Opens Edit Profile and scrolls to the Compatibility Check section. */
  editCompatibility(): void {
    if (!this.isEditMode()) this.toggleEditMode();
    this.compatExpanded.set(true);
    setTimeout(() => {
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.querySelector('.cf-compat')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }, 80);
  }
  // A friend's own read on a crush shared with them
  voteScore = signal<number | null>(null);
  voteNote = signal('');
  voteBusy = signal(false);
  myVote = computed(() => {
    const me = this.security.currentUserId();
    return (this.crush()?.friendCompatibility || []).find((vote) => vote.userId === me) || null;
  });
  private readonly seedVote = effect(() => {
    const mine = this.myVote();
    untracked(() => { this.voteScore.set(mine ? mine.score : null); this.voteNote.set(mine?.note || ''); });
  });
  setVoteScore(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.voteScore.set(Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null);
  }
  async saveVote(crushId: string): Promise<void> {
    const score = this.voteScore();
    if (score === null || this.voteBusy()) return;
    this.voteBusy.set(true);
    try {
      const votes = await this.dataService.voteCompatibility(crushId, score, this.voteNote().trim());
      if (votes) {
        this.friendCrush.update((c) => c ? { ...c, friendCompatibility: votes } : c);
        this.modal.show(`Your read is in: ${score}% ${compatibilityLabel(score)}.`);
      }
    } finally {
      this.voteBusy.set(false);
    }
  }
  async retractVote(crushId: string): Promise<void> {
    if (this.voteBusy()) return;
    this.voteBusy.set(true);
    try {
      const votes = await this.dataService.retractCompatibilityVote(crushId);
      if (votes) this.friendCrush.update((c) => c ? { ...c, friendCompatibility: votes } : c);
    } finally {
      this.voteBusy.set(false);
    }
  }
  friendCrushOwnerId = signal<string | null>(null);
  friendCrushOwnerName = signal<string | null>(null);
  friendCrushLoading = signal(false);
  friendCrushNotFound = signal(false);
  /** The shared-crush request failed for a reason other than "not shared" (offline, server error). */
  friendCrushError = signal(false);
  private destroyRef = inject(DestroyRef);
  private location = inject(Location);
  /** Whether the "Show more details" section is expanded on the read-only friend view. */
  showFullCrushDetails = signal(false);
  /**
   * The update feed sits above the details, except on the visit right after the crush
   * was created, when you check what you just entered (DEX-48). That only happens once.
   */
  feedFirst = signal(true);
  /** Memorable Moments can run long, so it starts folded (DEX-48). */
  momentsExpanded = signal(false);


  toggleFullCrushDetails(): void {
    this.showFullCrushDetails.update((v) => !v);
  }
  /** The owner page's Compatibility section (above Social Connections) starts collapsed. */
  compatExpanded = signal(false);
  toggleCompat(): void {
    this.compatExpanded.update((v) => !v);
  }
  /** One line for the collapsed Compatibility header: your read and how many friends weighed in. */
  compatSummary(crush: CrushProfile): string {
    const mine = crush.compatibility?.score;
    const yours = mine != null ? `Your read ${mine}% ${this.compatLabel(mine)}` : 'Not rated yet';
    const fr = friendsRead(crush.friendCompatibility);
    const friends = fr ? `${fr.count} ${fr.count === 1 ? 'friend has' : 'friends have'} weighed in` : 'no friends have weighed in yet';
    return `${yours} · ${friends}`;
  }
  safetyState = signal<'Draft' | 'Sent' | 'Safe' | 'Urgent'>('Draft');
  onDateMode = signal(false);
  // A getter, not a field: in the bundled test run the enum can still be loading when the class is built.
  get statuses(): typeof CrushStatus { return CrushStatus; }
  isEditMode = signal(false);
  showShareSelector = signal(false);
  showStatusVisibilityModal = signal(false);
  showVibeBanner = signal(true);
  showSafetySetup = signal(false);
  statusQuickEditOpen = signal(false);
  quickStatusDraft = signal<CrushStatus | null>(null);
  pendingStatusValue = signal<CrushStatus | null>(null);
  statusVisibilityMode = signal<'private' | 'public'>('private');
  vibePromptFrequencyHours = signal(24);
  friends = signal<User[]>([]);
  pendingVibe = signal(0);
  shareFriendIds = signal<string[]>([]);
  pendingVisibilityFriendIds = signal<string[]>([]);
  /** Owner-only: see this crush the way a friend you've shared it with sees it. */
  previewAsFriend = signal(false);
  safetyDurationMinutes = signal<number>(60);
  safetyContactIds = signal<string[]>([]);
  safetyDurationOptions = [30, 60, 90, 120, 150, 180, 210, 240];
  vibePromptOptions = [
    { label: 'Every 6 hours', hours: 6 },
    { label: 'Every 12 hours', hours: 12 },
    { label: 'Daily', hours: 24 },
    { label: 'Every 2 days', hours: 48 },
    { label: 'Weekly', hours: 168 }
  ];
  private halfwaySafetyTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRedFlagLogs = new Set<string>();

  editForm: CrushFormValue = emptyCrushFormValue();

  /** The "Other" detail notes and private notes, split out of customNotes for the view. */
  parsedNotes = computed(() => parseCustomNotes(this.crush()?.customNotes));
  /** Red flags and Safety Check are parked for a later release (PARKED_FEATURES_ENABLED). */
  readonly parkedFeaturesEnabled = PARKED_FEATURES_ENABLED;

  /** Hair / Eyes / Build for the Info grid: the picked options, with the "Other" answer written out in its place. */
  listWithOther(items: ReadonlyArray<string> | undefined, otherText: string): string {
    const picked = (items || []).filter((item) => item !== OTHER_LABEL);
    const other = otherText.trim();
    if (other) picked.push(other);
    return picked.length ? picked.join(', ') : (items?.length ? OTHER_LABEL : '');
  }

  crush = computed(() => {
    const id = this.crushId();
    if (!id) return null;
    const own = this.dataService.visibleCrushes().find(c => c.id === id);
    if (own) return own;
    return this.friendCrush();
  });

  /** True when the crush being viewed belongs to a friend (read-only view, no edit/share/archive controls). */
  isReadOnlyFriendView = computed(() => {
    const id = this.crushId();
    if (!id) return false;
    const own = this.dataService.visibleCrushes().find(c => c.id === id);
    return !own && !!this.friendCrush();
  });

  entries = computed(() => {
    const id = this.crushId();
    if (!id) return [];
    return this.dataService.getEntriesForCrush(id)();
  });

  /**
   * Journal entries a friend has specifically shared with *me* about this crush
   * (used only in the read-only friend view, since `entries` above only covers
   * entries the viewer owns themselves).
   */
  sharedEntriesForCrush = computed(() => {
    const id = this.crushId();
    if (!id) return [];
    return this.dataService.getSharedEntries()()
      .filter((entry) => entry.crushId === id)
      .slice()
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  });

  /**
   * Your own notes on this crush that are visible to at least one friend (public
   * or shared with specific friends) -- what "View as Friend" shows in place of
   * `sharedEntriesForCrush`, which is empty here since it's your own crush.
   */
  previewSharedEntries = computed(() =>
    this.entries()
      .filter((entry) => isFriendUpdate(entry) || (!isPrivateNote(entry) && (entry.visibility || []).length > 0))
      .slice()
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
  );

  /** True if the crush being viewed has any additional public details beyond the brief header (used to show/hide the "Show more" button on the read-only friend view). */
  hasMoreCrushDetails = computed(() => {
    const c = this.crush();
    if (!c) return false;
    return !!(
      c.customNotes || c.pronouns || c.category || c.dateOfBirth || c.family || c.memorableMoments ||
      (c.friends && c.friends.length) ||
      c.heartbreakSong || c.heartbreakRecovery || c.redFlagReason ||
      (c.hair && c.hair.length) || (c.eyes && c.eyes.length) || (c.build && c.build.length) ||
      (c.social && Object.values(c.social).some((v) => !!v))
    );
  });

  /** Owner view: anything for the top card's More details list. */
  hasOwnerMoreDetails = computed(() => {
    const c = this.crush();
    if (!c) return false;
    const notes = this.parsedNotes();
    return !!(
      c.dateOfBirth || c.pronouns || c.family || (c.friends && c.friends.length) ||
      (c.hair && c.hair.length) || (c.eyes && c.eyes.length) || (c.build && c.build.length) ||
      notes.relationshipNotes || c.heartbreakSong || c.heartbreakRecovery
    );
  });

  /** Updates For Friends on this crush, newest first (DEX-44). */
  updateEntries = computed(() =>
    this.entries()
      .filter(isFriendUpdate)
      .slice()
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
  );

  /** Notes only you can see; they move to the Vault in DEX-43. */
  privateNoteEntries = computed(() =>
    this.entries()
      .filter(isPrivateNote)
      .slice()
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
  );

  updateDraft = signal('');

  /** Who an update reaches: whoever the crush is shared with right now. */
  updateAudience(crush: CrushProfile): string[] {
    return this.friendsSharedWith(crush).map((friend) => personName(friend));
  }

  /** Under each update on your crush: who can see it right now. */
  ownerSharedWithText(crush: CrushProfile): string {
    const names = this.updateAudience(crush);
    return names.length ? `Shared with ${names.join(', ')}` : 'Only you';
  }

  /** Under each update on a friend's crush: you, plus however many others it's shared with. */
  friendSharedWithText(crush: CrushProfile): string {
    const others = Math.max(0, (crush.visibility || []).length - 1);
    return others ? `Shared with you and ${others} other${others === 1 ? '' : 's'}` : 'Shared with you';
  }

  saveUpdateEdit(entry: Entry, content: string): void {
    this.noteDraft = content;
    void this.saveEditNote(entry);
  }

  /** Share Update: "Send update?" Yes posts it to everyone this crush is shared with; No keeps the draft. */
  shareUpdate(crushId: string, text: string = this.updateDraft()): void {
    const content = text.trim();
    if (!content) return;
    if (!this.security.moderateContent(content)) {
      this.modal.show('Update flagged by AI moderation for safety.');
      return;
    }
    this.modal.confirm(
      SHARE_UPDATE_CONFIRM_TEXT,
      () => {
        void this.dataService.addEntry({
          crushId,
          type: 'Update',
          content,
          isBurnAfterReading: false,
          visibility: [],
          isSensitive: false
        }).then(() => {
          // Posted on a friend's crush: it shows in the shared list once the server has it.
          if (this.isReadOnlyFriendView()) void this.dataService.refreshSharedEntries();
        });
        this.updateDraft.set('');
      },
      undefined,
      { title: SHARE_UPDATE_CONFIRM_TITLE, confirmLabel: 'Yes', cancelLabel: 'No' }
    );
  }

  getCrushDisplayName(crush: CrushProfile): string {
    return crush.displayName === 'fullName' && crush.fullName?.trim()
      ? crush.fullName
      : crush.nickname;
  }

  pronounLabel = pronounLabel;

  /** "Denver • 29 years": only the parts that are filled in; empty when neither is (DEX-13). */
  crushSubtitle(crush: CrushProfile): string {
    const age = this.getCrushAge(crush);
    return [age !== null ? `${age} years` : '', crush.location?.trim()]
      .filter(Boolean)
      .join(' • ');
  }

  /** From the birthday when there is one (so it stays current), otherwise the typed age. */
  getCrushAge(crush: CrushProfile): number | null {
    return crushAge(crush);
  }

  /** The name that isn't the headline name: the first name under a nickname, or the other way round. */
  crushOtherName(crush: CrushProfile): string {
    const shown = this.getCrushDisplayName(crush).trim();
    const other = crush.displayName === 'fullName' ? crush.nickname?.trim() : crush.fullName?.trim();
    return other && other !== shown ? other : '';
  }

  /** The first details on the top card (DEX-41): what they do, then where and when you met. */
  crushKeyDetails(crush: CrushProfile): { label: string; value: string }[] {
    const rows: { label: string; value: string }[] = [];
    if (crush.occupation?.trim()) rows.push({ label: 'Occupation', value: crush.occupation.trim() });
    if (crush.grade?.trim()) rows.push({ label: 'Grade', value: crush.grade.trim() });
    if (crush.howWeMet?.trim()) rows.push({ label: 'Where we met', value: crush.howWeMet.trim() });
    if (crush.whenWeMet?.trim()) rows.push({ label: 'When we met', value: crush.whenWeMet.trim() });
    return rows;
  }

  /** "12 March 2001" for the More details list. */
  birthdayLabel(crush: CrushProfile): string {
    if (!crush.dateOfBirth) return '';
    const date = new Date(`${String(crush.dateOfBirth).slice(0, 10)}T00:00:00`);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  }

  getRelationshipLabels(crush: CrushProfile): string[] {
    const labels = Array.isArray(crush.relationshipLabels) ? crush.relationshipLabels : [];
    return [...new Set(labels.filter((label) => typeof label === 'string' && label.trim().length > 0))];
  }

  redFlagEntries = computed(() =>
    this.entries()
      .filter((entry) => entry.type === 'RedFlag')
      .slice()
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, (this.crush()?.redFlags || 0) > 0 ? 1 : 0)
  );


  selectedSafetyContactNames = computed(() => {
    const selected = this.safetyContactIds();
    if (selected.length === 0) return '';
    const byId = new Map(this.friends().map((friend) => [friend.id, personName(friend)]));
    return selected.map((id) => byId.get(id) || id).join(', ');
  });

  constructor() {
    this.loadFriends();
    this.loadVibePromptFrequency();
    this.refreshVibePromptVisibility();
    void this.messaging.loadConversationSummaries();
    // The same page instance is reused when going from one crush straight to
    // another (e.g. two Tea cards in a row), so follow the id rather than read it once.
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.crushId.set(params.get('id'));
      const crushId = params.get('id') || '';
      this.feedFirst.set(!this.isFirstVisitAfterCreating(crushId));
      this.compatSnoozedAt.set(Number(localStorage.getItem(`compat_checked_${crushId}`) || 0) || 0);
      this.checkInScore.set(null);
      this.loadSeenVotes(crushId);
      this.friendCrush.set(null);
      this.friendCrushOwnerId.set(null);
      this.friendCrushOwnerName.set(null);
      this.friendCrushNotFound.set(false);
      this.friendCrushError.set(false);
      void this.loadFriendCrushIfNeeded();
      // Pick up reactions and comments friends left since this was loaded (DEX-45).
      void this.dataService.refreshEntryActivity();
    });
    // From a Tea link or notification (?update=<id>): scroll to that update once it's on screen.
    // Only when the id changes, so a later re-emission of the same link doesn't pull the page down again (DEX-75).
    this.route.queryParamMap.pipe(
      map((params) => params.get('update')),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe((updateId) => {
      if (updateId) this.scrollToUpdate(updateId);
    });
  }

  /** True once, on the visit New Crush opens right after saving this crush. */
  private isFirstVisitAfterCreating(crushId: string): boolean {
    const state = (typeof history !== 'undefined' ? history.state : null) as { justCreated?: string } | null;
    if (!crushId || state?.justCreated !== crushId) return false;
    const key = `dexii_crush_opened_${crushId}`;
    try {
      if (sessionStorage.getItem(key)) return false;
      sessionStorage.setItem(key, '1');
    } catch { /* storage blocked: still show details first this once */ }
    return true;
  }

  /**
   * Scrolls one update into the middle of the screen and glows it briefly, so you land on what
   * a Tea link or notification was about. Retries for about 3 seconds while the feed loads.
   */
  private scrollToUpdate(updateId: string, attempt = 0): void {
    if (typeof document === 'undefined' || attempt > 20) return;
    const el = document.getElementById(`update-${updateId}`);
    if (!el) {
      setTimeout(() => this.scrollToUpdate(updateId, attempt + 1), 150);
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('ut-item--highlight');
    setTimeout(() => el.classList.remove('ut-item--highlight'), 2400);
  }

  /**
   * If the requested crush isn't in the viewer's own list (e.g. they arrived via a
   * "friend shared a new crush" notification, or a link from a friend's profile page),
   * fetch it as a read-only shared crush instead of showing a blank page.
   */
  /** Back to where this crush was opened from (Tea, chat, a friend's page); else a sensible home. */
  goBack(event: Event): void {
    event.preventDefault();
    const state = (typeof history !== 'undefined' ? history.state : null) as { navigationId?: number } | null;
    if (state?.navigationId && state.navigationId > 1) {
      this.location.back();
      return;
    }
    const friendView = this.isReadOnlyFriendView() || this.friendCrushNotFound() || this.friendCrushError();
    void this.router.navigate([friendView ? '/friends' : '/dashboard']);
  }

  async loadFriendCrushIfNeeded(): Promise<void> {
    const id = this.crushId();
    if (!id) return;
    if (this.dataService.visibleCrushes().find(c => c.id === id)) return;

    this.friendCrushLoading.set(true);
    this.friendCrushNotFound.set(false);
    this.friendCrushError.set(false);
    try {
      const result = await this.friendsApi.getSharedCrush(id);
      if (id !== this.crushId()) return; // navigated on while loading
      if (result.kind === 'ok') {
        this.friendCrush.set(result.crush);
        this.friendCrushOwnerId.set(result.ownerId);
        this.friendCrushOwnerName.set(result.ownerName);
      } else if (result.kind === 'error') {
        this.friendCrushError.set(true);
      } else {
        this.friendCrushNotFound.set(true);
      }
    } finally {
      this.friendCrushLoading.set(false);
    }
  }

  asSelectValue(event: Event): string {
    const target = event.target as HTMLSelectElement | null;
    return target?.value ?? '';
  }

  openQuickStatusEditor(crush: CrushProfile): void {
    this.quickStatusDraft.set(crush.status || this.statuses.Undefined);
    this.statusQuickEditOpen.set(true);
  }

  closeQuickStatusEditor(): void {
    this.statusQuickEditOpen.set(false);
    this.quickStatusDraft.set(null);
    this.cancelQuickStatusChange();
  }

  beginQuickStatusChange(crushId: string, statusValue: string): void {
    const crush = this.crush();
    if (!crush || crush.id !== crushId) return;

    const nextStatus = statusValue as CrushStatus;
    this.quickStatusDraft.set(nextStatus);

    if (nextStatus === crush.status) {
      return;
    }

    const sharedFriendIds = this.friends()
      .filter((friend) => this.isShared(crush, friend.id))
      .map((friend) => friend.id);
    const allFriendIds = this.friends().map((friend) => friend.id);
    const isPublic = allFriendIds.length > 0 && sharedFriendIds.length === allFriendIds.length;

    this.pendingStatusValue.set(nextStatus);
    // Only new picks live here; friends already shared with are shown as such.
    this.pendingVisibilityFriendIds.set([]);
    this.statusVisibilityMode.set(isPublic ? 'public' : 'private');
    this.showStatusVisibilityModal.set(true);
  }

  setStatusVisibilityMode(mode: 'private' | 'public'): void {
    this.statusVisibilityMode.set(mode);
  }

  /** Friends who already see this crush; the status modal can't take them off. */
  isAlreadySharedWith(friendId: string): boolean {
    const crush = this.crush();
    return Boolean(crush && this.isShared(crush, friendId));
  }

  isPendingVisibilityFriendSelected(friendId: string): boolean {
    return this.isAlreadySharedWith(friendId) || this.pendingVisibilityFriendIds().includes(friendId);
  }

  togglePendingVisibilityFriend(friendId: string): void {
    if (this.isAlreadySharedWith(friendId)) return;
    this.pendingVisibilityFriendIds.update((ids) =>
      ids.includes(friendId) ? ids.filter((id) => id !== friendId) : [...ids, friendId]
    );
  }

  private selectableVisibilityFriendIds(): string[] {
    return this.friends().map((friend) => friend.id).filter((id) => !this.isAlreadySharedWith(id));
  }

  areAllPendingVisibilityFriendsSelected(): boolean {
    const selectable = this.selectableVisibilityFriendIds();
    return selectable.length > 0 && selectable.every((id) => this.pendingVisibilityFriendIds().includes(id));
  }

  toggleAllPendingVisibilityFriends(): void {
    const selectable = this.selectableVisibilityFriendIds();
    if (selectable.length === 0) return;
    if (this.areAllPendingVisibilityFriendsSelected()) {
      this.pendingVisibilityFriendIds.set([]);
      return;
    }
    this.pendingVisibilityFriendIds.set(selectable);
  }

  cancelQuickStatusChange(): void {
    const crush = this.crush();
    this.showStatusVisibilityModal.set(false);
    this.pendingStatusValue.set(null);
    this.statusVisibilityMode.set('private');
    this.pendingVisibilityFriendIds.set([]);
    this.quickStatusDraft.set(crush?.status || this.statuses.Undefined);
  }

  ngOnDestroy(): void {
    this.clearSafetyTimers();
  }

  private async loadFriends() {
    if (!this.friendsApi.isAuthenticated()) return;
    try {
      const data = await this.friendsApi.listFriends();
      this.friends.set(data.map(f => ({
        id: f.id || f.username,
        username: f.username,
        displayName: f.displayName || '',
        friends: [],
        blockedUsers: [],
        subscriptionTier: SubscriptionTier.Free,
        isVerified18: true,
        avatarUrl: f.avatarUrl,
        friendCategories: f.friendCategories || ['Close Friends']
      } as User)));
    } catch (err) {
      console.error('Failed to load friends', err);
    }
  }

  private getVibePromptSettingsKey(): string {
    const username = this.security.currentUser() || 'dexii_demo_user';
    return `dexii_vibe_prompt_hours_${username}`;
  }

  private getVibeCheckedKey(crushId: string): string {
    return `vibe_checked_${crushId}`;
  }

  private loadVibePromptFrequency(): void {
    const raw = localStorage.getItem(this.getVibePromptSettingsKey());
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      this.vibePromptFrequencyHours.set(parsed);
    }
  }

  private refreshVibePromptVisibility(): void {
    const id = this.crushId();
    if (!id) {
      this.showVibeBanner.set(false);
      return;
    }

    const last = Number(localStorage.getItem(this.getVibeCheckedKey(id)) || 0);
    if (!Number.isFinite(last) || last <= 0) {
      this.showVibeBanner.set(true);
      return;
    }

    const cooldownMs = this.vibePromptFrequencyHours() * 60 * 60 * 1000;
    this.showVibeBanner.set(Date.now() - last >= cooldownMs);
  }

  setVibePromptFrequency(value: unknown): void {
    const hours = Number(value);
    if (!Number.isFinite(hours) || hours <= 0) return;
    this.vibePromptFrequencyHours.set(hours);
    localStorage.setItem(this.getVibePromptSettingsKey(), String(hours));
    this.refreshVibePromptVisibility();
  }

  dismissVibePrompt(crushId: string): void {
    localStorage.setItem(this.getVibeCheckedKey(crushId), String(Date.now()));
    this.showVibeBanner.set(false);
  }

  logRedFlag(id: string) {
    const c = this.crush();
    if (!c) return;
    if ((c.redFlags || 0) > 0) {
      this.showRedFlagReason(c);
      return;
    }
    if (this.pendingRedFlagLogs.has(id)) return;

    this.pendingRedFlagLogs.add(id);
    this.modal.prompt('Why are you adding a red flag?', c.redFlagReason || '', (reason) => {
      if (!this.pendingRedFlagLogs.has(id)) return;
      this.pendingRedFlagLogs.delete(id);

      const trimmedReason = reason.trim();
      if (!trimmedReason) {
        this.modal.show('Please add a reason before saving the red flag.');
        return;
      }

      const latestCrush = this.dataService.visibleCrushes().find((item) => item.id === id);
      if (!latestCrush) return;
      if ((latestCrush.redFlags || 0) > 0) {
        this.showRedFlagReason(latestCrush);
        return;
      }

      this.dataService.setRedFlag(id, trimmedReason);
      this.dataService.addEntry({
        crushId: id,
        type: 'RedFlag',
        content: `Red flag added: ${trimmedReason}`,
        isBurnAfterReading: false,
        visibility: [],
        isSensitive: false,
        redFlagCount: 1
      });
      this.modal.show(`Red flag added: ${trimmedReason}`);
    }, () => {
      this.pendingRedFlagLogs.delete(id);
    });
  }

  showRedFlagReason(crush: CrushProfile) {
    const reason = (crush.redFlagReason || '').trim();
    if (!reason) {
      this.modal.show('This crush has one red flag, but no reason was saved yet.');
      return;
    }

    this.modal.show(`Red flag reason: ${reason}`);
  }

  removeRedFlag(id: string) {
    this.modal.confirm('Remove the red flag from this crush?', () => {
      this.dataService.clearRedFlag(id);
      this.modal.show('Red flag removed.');
    });
  }

  private applyVibeLog(id: string, rating: number, reason?: string): void {
    const num = Math.max(1, Math.min(5, rating));
    const trimmedReason = (reason || '').trim();
    this.dataService.updateVibe(id, num);
    this.dataService.addEntry({
      crushId: id,
      type: 'Note',
      content: trimmedReason
        ? `Vibe logged: ${'★'.repeat(num)}${'☆'.repeat(5 - num)} (${num}/5)\nWhy: ${trimmedReason}`
        : `Vibe logged: ${'★'.repeat(num)}${'☆'.repeat(5 - num)} (${num}/5)`,
      isBurnAfterReading: false,
      visibility: [],
      isSensitive: false
    });

    const c = this.crush();
    if (c) {
      const history = [...(c.vibeHistory || [])];
      if (history.length >= 10) history.shift();
      history.push(num);
      this.dataService.updateCrush({ ...c, rating: num, vibeHistory: history }, { fields: ['rating', 'vibeHistory'] });
    }
    localStorage.setItem(this.getVibeCheckedKey(id), String(Date.now()));
    this.showVibeBanner.set(false);
    this.pendingVibe.set(0);
  }

  logVibeInline(id: string, rating: number) {
    const num = Math.max(1, Math.min(5, rating));
    this.modal.prompt(
      `Optional: add a note for why today's vibe is ${num}/5.`,
      '',
      (reason) => {
        const trimmedReason = (reason || '').trim();
        if (trimmedReason && !this.security.moderateContent(trimmedReason)) {
          this.modal.show('Vibe note flagged by AI moderation. Logged vibe without note.');
          this.applyVibeLog(id, num);
          return;
        }
        this.applyVibeLog(id, num, trimmedReason);
      },
      () => this.applyVibeLog(id, num)
    );
  }


  setSafetyDuration(value: unknown): void {
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes < 30) return;
    this.safetyDurationMinutes.set(minutes);
  }

  isSafetyContact(friendId: string): boolean {
    return this.safetyContactIds().includes(friendId);
  }

  toggleSafetyContact(friendId: string): void {
    this.safetyContactIds.update((ids) =>
      ids.includes(friendId) ? ids.filter((id) => id !== friendId) : [...ids, friendId]
    );
  }

  private getSafetyContacts(): User[] {
    const selected = new Set(this.safetyContactIds());
    return this.friends().filter((friend) => selected.has(friend.id));
  }

  private clearSafetyTimers(): void {
    if (this.halfwaySafetyTimer) {
      clearTimeout(this.halfwaySafetyTimer);
      this.halfwaySafetyTimer = null;
    }
  }

  private supportsBrowserNotifications(): boolean {
    return typeof window !== 'undefined' && 'Notification' in window;
  }

  private async ensureSafetyNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
    if (!this.supportsBrowserNotifications()) {
      return 'unsupported';
    }
    if (Notification.permission === 'granted') {
      return 'granted';
    }
    if (Notification.permission === 'denied') {
      return 'denied';
    }
    return Notification.requestPermission();
  }

  private showHalfwaySafetyNotification(): void {
    if (!this.supportsBrowserNotifications() || Notification.permission !== 'granted') {
      return;
    }

    const crushName = this.crush()?.nickname || 'your date';
    const notification = new Notification('Dexii Safety Check-In', {
      body: `Halfway reminder for ${crushName}: check in and confirm you are safe/having fun.`,
      tag: `dexii-safety-halfway-${this.crushId() || 'current'}`,
      requireInteraction: true
    });

    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  }

  private scheduleHalfwayCheck(crushId: string): void {
    this.clearSafetyTimers();
    const durationMs = this.safetyDurationMinutes() * 60 * 1000;
    const halfwayMs = Math.max(1000, Math.floor(durationMs / 2));

    this.halfwaySafetyTimer = setTimeout(() => {
      if (this.safetyState() !== 'Sent') {
        return;
      }

      this.showHalfwaySafetyNotification();
      const contacts = this.getSafetyContacts();
      this.modal.confirm(
        `Halfway check-in (${this.safetyDurationMinutes()} min plan): are you safe and having fun?`,
        () => {
          contacts.forEach((friend) => {
            this.messaging.sendMessage({
              senderId: 'me',
              receiverId: friend.id,
        isSafetyAlert: true,
              content: `Halfway check-in: I'm safe and having fun with ${this.crush()?.nickname || 'my date'}.`
            });
            this.dataService.addEntry({
              crushId,
              type: 'SafetyCheck',
              content: `Halfway check-in sent to ${personName(friend)}: safe and having fun.`,
              visibility: [],
              isSensitive: true,
              safetyStatus: 'Sent',
              safetyContactId: friend.id
            });
          });
          this.modal.show('Great. Halfway safety check-in sent.');
        },
        () => {
          this.modal.show('If anything feels off, tap URGENT in the safety bar at the top.');
        }
      );
    }, halfwayMs);
  }

  async startSafetyCheck(id: string): Promise<void> {
    if (!this.gate.canUseSafetyCheck()) {
      this.showSafetyUpgrade.set(true);
      return;
    }
    const contacts = this.getSafetyContacts();
    if (contacts.length === 0) {
      this.modal.show('Choose at least one trusted friend for this safety check.');
      return;
    }

    const notificationPermission = await this.ensureSafetyNotificationPermission();

    this.safetyState.set('Sent');
    contacts.forEach((friend) => {
      this.dataService.addEntry({
        crushId: id,
        type: 'SafetyCheck',
        content: `Safety check started and shared with ${personName(friend)}.`,
        visibility: [],
        isSensitive: true,
        safetyStatus: 'Sent',
        safetyContactId: friend.id
      });

      this.messaging.sendMessage({
        senderId: 'me',
        receiverId: friend.id,
        isSafetyAlert: true,
        content: `Safety check started for ${this.crush()?.nickname || 'my date'}. Check-in interval: ${this.safetyDurationMinutes()} minutes.`
      });
    });
    this.scheduleHalfwayCheck(id);

    if (notificationPermission === 'granted') {
      this.modal.show('Safety Check enabled. Trusted contacts were notified and you will get a phone/browser notification at halfway.');
      return;
    }

    if (notificationPermission === 'denied') {
      this.modal.show('Safety Check enabled. Trusted contacts were notified. Browser notifications are blocked, so halfway check-in will appear in-app only.');
      return;
    }

    this.modal.show('Safety Check enabled. Trusted contacts were notified, and a halfway in-app check-in is scheduled.');
  }

  markSafe(id: string) {
    this.clearSafetyTimers();
    this.safetyState.set('Safe');
    this.getSafetyContacts().forEach((friend) => {
      this.dataService.addEntry({
        crushId: id,
        type: 'SafetyCheck',
        content: `Safety check resolved: marked safe with ${personName(friend)}.`,
        visibility: [],
        isSensitive: true,
        safetyStatus: 'Safe',
        safetyContactId: friend.id
      });
      this.messaging.sendMessage({
        senderId: 'me',
        receiverId: friend.id,
        isSafetyAlert: true,
        content: `Safety check resolved: I'm safe and good.`
      });
    });
    this.modal.show('Safety Check resolved and marked Safe.');
  }

  triggerEmergency(id: string) {
    this.clearSafetyTimers();
    this.safetyState.set('Urgent');
    this.getSafetyContacts().forEach((friend) => {
      this.dataService.addEntry({
        crushId: id,
        type: 'SafetyCheck',
        content: `Emergency mode escalated and sent to ${personName(friend)}.`,
        visibility: [],
        isSensitive: true,
        safetyStatus: 'Urgent',
        safetyContactId: friend.id
      });
      this.messaging.sendMessage({
        senderId: 'me',
        receiverId: friend.id,
        isSafetyAlert: true,
        content: `🚨 Emergency mode enabled for ${this.crush()?.nickname || 'my date'}. Please check in now.`
      });
    });
    this.modal.show('Emergency Mode enabled. Trusted contacts alerted urgently.');
  }

  toggleArchive(crush: CrushProfile) {
    const isRestoring = crush.status === CrushStatus.Archived;
    this.modal.confirm(
      isRestoring
        ? 'Restore this crush from the archive?'
        : 'Archive this crush? You can restore it later from the Archive view.',
      () => {
        const newStatus = isRestoring ? CrushStatus.Crush : CrushStatus.Archived;
        const updatedCrush = { ...crush, status: newStatus };
        this.dataService.updateCrush(updatedCrush, { fields: ['status'] });
        this.modal.show(isRestoring ? 'Crush restored from archive.' : 'Crush archived.');
      },
      undefined,
      { title: isRestoring ? 'Restore crush?' : 'Archive crush?', confirmLabel: isRestoring ? 'Restore' : 'Archive' }
    );
  }

  openShareSelector(crushId: string): void {
    if (this.friends().length === 0) {
      this.modal.show('Add at least one friend first to share.');
      return;
    }
    this.shareFriendIds.set(this.friends().filter((friend) => this.crush() ? this.isShared(this.crush()!, friend.id) : false).map((friend) => friend.id));
    this.showShareSelector.set(true);
  }

  closeShareSelector(): void {
    this.showShareSelector.set(false);
    this.shareFriendIds.set([]);
  }

  isShareFriendSelected(friendId: string): boolean {
    return this.shareFriendIds().includes(friendId);
  }

  areAllShareFriendsSelected(): boolean {
    const friends = this.friends();
    return friends.length > 0 && this.shareFriendIds().length === friends.length;
  }

  toggleSelectAllShareFriends(): void {
    const friends = this.friends();
    if (friends.length === 0) return;
    if (this.areAllShareFriendsSelected()) {
      this.shareFriendIds.set([]);
      return;
    }

    this.shareFriendIds.set(friends.map((friend) => friend.id));
  }

  confirmShareSelected(crushId: string): void {
    const selectedIds = this.shareFriendIds();
    if (selectedIds.length === 0) {
      this.modal.show('Select at least one friend to share with.');
      return;
    }

    const crush = this.crush();
    if (!crush) {
      this.modal.show('Unable to share right now.');
      return;
    }

    const selectedFriends = this.friends().filter((friend) => selectedIds.includes(friend.id));
    const selectedSet = new Set(selectedIds);


    const friendLabel = this.describeFriendsForShare(selectedFriends);
    this.modal.confirm(
      `Share this crush with ${friendLabel}? They'll be able to see what you've shared.`,
      () => {
        const currentSet = new Set(this.friends().filter((friend) => this.isShared(crush, friend.id)).map((friend) => friend.id));
        this.friends().forEach((friend) => {
          const shouldBeSelected = selectedSet.has(friend.id);
          const isSelected = currentSet.has(friend.id);
          if (shouldBeSelected !== isSelected) {
            this.dataService.toggleCrushVisibility(crushId, friend.id);
          }
        });

        this.closeShareSelector();
        this.modal.show(`Crush shared with ${selectedFriends.length} friend${selectedFriends.length === 1 ? '' : 's'}.`);
      }
    );
  }

  shareWithFriend(crushId: string, friendId: string, friendName?: string): void {
    this.toggleShareFriend(friendId, friendName);
  }

  toggleShareFriend(friendId: string, friendName?: string): void {
    this.shareFriendIds.update((ids) =>
      ids.includes(friendId) ? ids.filter((id) => id !== friendId) : [...ids, friendId]
    );
  }


  // ---- Edit / delete a note ----
  editingNoteId = signal<string | null>(null);
  noteDraft = '';

  startEditNote(entry: Entry): void {
    this.editingNoteId.set(entry.id);
    this.noteDraft = entry.content;
  }

  cancelEditNote(): void {
    this.editingNoteId.set(null);
    this.noteDraft = '';
  }

  async saveEditNote(entry: Entry): Promise<void> {
    const draft = this.noteDraft.trim();
    if (!draft) return;
    if (!this.security.moderateContent(draft)) {
      this.modal.show('Note flagged by AI moderation for safety.');
      return;
    }
    if (draft === entry.content) {
      this.cancelEditNote();
      return;
    }
    await this.dataService.updateEntryContent(entry.id, draft);
    this.cancelEditNote();
    this.modal.show(isFriendUpdate(entry) ? 'Update edited.' : 'Note updated.');
  }

  deleteNote(entry: Entry): void {
    const update = isFriendUpdate(entry);
    this.modal.confirm(
      update ? 'Delete this update? Friends will no longer see it. This cannot be undone.' : 'Delete this note? This cannot be undone.',
      () => { void this.dataService.deleteEntry(entry.id); },
      undefined,
      { title: update ? 'Delete update' : 'Delete note', confirmLabel: 'Delete', danger: true }
    );
  }


  /** Friends this crush is currently shared with (candidates for per-photo audiences). */
  friendsSharedWith(crush: CrushProfile) {
    return this.friends().filter((friend) => this.isShared(crush, friend.id));
  }

  isShared(crush: CrushProfile, friendId: string): boolean {
    return this.dataService.isCrushSharedWith(crush, friendId);
  }

  deleteCrush(crushId: string): void {
    this.modal.confirm(
      'Delete this crush and everything saved about them: notes, photos, history and anything you shared? This cannot be undone.',
      () => {
        this.dataService.deleteCrush(crushId);
        this.router.navigate(['/dashboard']);
      },
      undefined,
      { title: 'Delete crush?', confirmLabel: 'Delete', danger: true }
    );
  }

  toggleEditMode() {
    if (!this.isEditMode()) {
      this.showSafetySetup.set(false);
      // Entering edit mode - populate form
      const c = this.crush();
      if (c) {
        this.editForm = crushToFormValue(c);
      }
    }
    this.isEditMode.set(!this.isEditMode());
  }

  toggleSafetySetup(): void {
    this.showSafetySetup.update((open) => !open);
  }

  confirmQuickStatusChange(): void {
    const crush = this.crush();
    const nextStatus = this.pendingStatusValue();
    if (!crush || !nextStatus) {
      this.cancelQuickStatusChange();
      return;
    }

    // The status is saved on its own. Sharing can only grow from here: friends who
    // already see this crush keep seeing it, and any new picks are added on the
    // server, so nothing shared from another device is lost.
    this.dataService.updateCrush({ ...crush, status: nextStatus }, { fields: ['status'] });
    const wanted = this.statusVisibilityMode() === 'public'
      ? this.friends().map((friend) => friend.id)
      : this.pendingVisibilityFriendIds();
    const added = wanted.filter((id) => !this.isShared(crush, id));
    if (added.length > 0) void this.dataService.shareCrushWith(crush.id, added);
    this.showStatusVisibilityModal.set(false);
    this.pendingStatusValue.set(null);
    this.pendingVisibilityFriendIds.set([]);
    this.statusVisibilityMode.set('private');
    this.statusQuickEditOpen.set(false);
    this.quickStatusDraft.set(nextStatus);
    this.modal.show(`Status updated to ${nextStatus}.`);
  }

  private describeFriendsForShare(selectedFriends: User[]): string {
    if (selectedFriends.length === 0) return 'your selected friends';
    if (selectedFriends.length === 1) return personName(selectedFriends[0]);
    if (selectedFriends.length === 2) {
      return `${personName(selectedFriends[0])} and ${personName(selectedFriends[1])}`;
    }
    return `${personName(selectedFriends[0])}, ${personName(selectedFriends[1])}, and ${selectedFriends.length - 2} others`;
  }

  async saveEdit(crushId: string) {
    const current = this.crush();
    if (!current) return;

    if (!this.editForm.nickname.trim() && !this.editForm.fullName.trim()) {
      this.modal.show('Give them a nickname or a first name so you can find them.');
      return;
    }
    if (!crushFormTextFields(this.editForm).every((text) => this.security.moderateContent(text))) {
      this.modal.show('Profile text flagged by AI moderation.');
      return;
    }

    if (!this.editForm.avatarUrl) {
      // No picture chosen: give them a preset that stays stable for this nickname.
      this.editForm.avatarConfig = this.avatarRenderer.presetFor(this.editForm.nickname);
      this.editForm.avatarUrl = await this.avatarRenderer.render(this.editForm.avatarConfig, 256);
    }

    const pendingPhotos = [...this.editForm.pendingPhotos];
    this.dataService.updateCrush({
      ...current,
      ...formValueToCrushPatch(this.editForm),
      id: crushId
    }, { fields: CRUSH_FORM_FIELDS, silent: false });
    this.isEditMode.set(false);
    // "＋ Add More Pictures" in Edit: they go into the crush's gallery (DEX-59).
    if (pendingPhotos.length) void this.dataService.addCrushPhotos(crushId, pendingPhotos);
  }

  /** Page-level loading feeds the global overlay (app-loading-overlay). */
  private readonly loadingOverlay = inject(LoadingService).bindHere(computed(() => this.friendCrushLoading()));

  // Dropdown choices (app-select).
  readonly statusSelectOptions = [...CRUSH_STATUS_OPTIONS, { value: CrushStatus.Archived, label: 'Archived' }];
  readonly statusLabel = crushStatusLabel;
  readonly safetyDurationSelectOptions = this.safetyDurationOptions.map((minutes) => ({ value: minutes, label: `${minutes} min` }));
  readonly vibePromptSelectOptions = this.vibePromptOptions.map((option) => ({ value: option.hours, label: option.label }));
}
