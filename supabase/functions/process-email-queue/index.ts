// Drains the pgmq e-mail queues and delivers via Resend (_shared/mailer.ts).
// Invoked every minute by pg_cron through invoke_edge_function (x-cron-secret).
// email_send_log gets payload.log_recipient instead of the address when the
// sender set one (enqueueEmail's logAs, e.g. the account deletion notice).
import { createClient } from 'npm:@supabase/supabase-js@2.57.2'
import { cfg, loadConfig } from '../_shared/config.ts'
import { EmailSendError, sendEmail } from '../_shared/mailer.ts'
import { messageTtlMinutes, settlementNotice } from '../_shared/email-queue.ts'

const MAX_RETRIES = 5
const DEFAULT_BATCH_SIZE = 10
const DEFAULT_SEND_DELAY_MS = 200
const DEFAULT_AUTH_TTL_MINUTES = 15
const DEFAULT_TRANSACTIONAL_TTL_MINUTES = 60

// E.5: a sent settlement notice starts the riders' objection window. Failures
// are logged, never thrown: the mail is out, and cron-settlement alerts when a
// settlement has no recorded notice after 6 h.
// deno-lint-ignore no-explicit-any
async function reportNotice(supabase: any, queue: string, payload: Record<string, unknown>) {
  if (queue !== 'transactional_emails') return
  const notice = settlementNotice(payload)
  if (!notice) return
  const { error } = await supabase.rpc('mark_settlement_notice_sent', {
    p_ride: notice.ride_group_id,
    p_kind: notice.kind,
    p_shown_amount_cents: notice.shown_amount_cents,
    p_generation: notice.generation ?? null,
  })
  if (error) console.error('mark_settlement_notice_sent failed', { ride: notice.ride_group_id, error })
  // Amendment 8: this rider was told this top-up (the most that may be charged off-session).
  if (notice.payment_id && notice.topup_cents != null) {
    const { error: topupError } = await supabase.rpc('mark_topup_notice_sent', {
      p_payment: notice.payment_id,
      p_topup_cents: notice.topup_cents,
      p_generation: notice.generation ?? null,
    })
    if (topupError) console.error('mark_topup_notice_sent failed', { ride: notice.ride_group_id, error: topupError })
  }
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !supabaseServiceKey) {
    console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
    return jsonResponse({ error: 'Server configuration error' }, 500)
  }
  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  // Auth (verify_jwt = false): service-role bearer or the pg_cron secret.
  // Fail closed — a missing cron_secret row blocks the request.
  const authz = req.headers.get('Authorization') ?? ''
  let authorized = authz === `Bearer ${supabaseServiceKey}`
  if (!authorized) {
    const { data: secretRow } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'cron_secret')
      .maybeSingle()
    const expected = secretRow?.value as string | undefined
    authorized = !!expected && req.headers.get('x-cron-secret') === expected
  }
  if (!authorized) {
    console.warn('process-email-queue: rejected caller without valid credentials')
    return jsonResponse({ error: 'Forbidden' }, 403)
  }

  await loadConfig()
  if (!cfg('RESEND_API_KEY')) {
    // Leave messages queued until delivery is configured
    return jsonResponse({ skipped: true, reason: 'resend_not_configured' })
  }

  // 1. Check rate-limit cooldown and read queue config
  const { data: state } = await supabase
    .from('email_send_state')
    .select('retry_after_until, batch_size, send_delay_ms, auth_email_ttl_minutes, transactional_email_ttl_minutes')
    .single()

  if (state?.retry_after_until && new Date(state.retry_after_until) > new Date()) {
    return jsonResponse({ skipped: true, reason: 'rate_limited' })
  }

  const batchSize = state?.batch_size ?? DEFAULT_BATCH_SIZE
  const sendDelayMs = state?.send_delay_ms ?? DEFAULT_SEND_DELAY_MS
  const ttlMinutes: Record<string, number> = {
    auth_emails: state?.auth_email_ttl_minutes ?? DEFAULT_AUTH_TTL_MINUTES,
    transactional_emails: state?.transactional_email_ttl_minutes ?? DEFAULT_TRANSACTIONAL_TTL_MINUTES,
  }

  let totalProcessed = 0

  // 2. Process auth_emails first (priority), then transactional_emails
  for (const queue of ['auth_emails', 'transactional_emails']) {
    const dlq = `${queue}_dlq`
    const { data: messages, error: readError } = await supabase.rpc('read_email_batch', {
      queue_name: queue,
      batch_size: batchSize,
      vt: 30,
    })

    if (readError) {
      console.error('Failed to read email batch', { queue, error: readError })
      continue
    }

    if (!messages?.length) continue

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i]
      const payload = msg.message

      // Drop expired messages (TTL exceeded). Settlement notices carry their
      // own ttl_minutes (1440, E.5); everything else keeps the queue TTL.
      if (payload.queued_at) {
        const ageMs = Date.now() - new Date(payload.queued_at).getTime()
        const ttl = messageTtlMinutes(queue, payload, ttlMinutes)
        const maxAgeMs = ttl * 60 * 1000
        if (ageMs > maxAgeMs) {
          console.warn('Email expired (TTL exceeded)', {
            queue,
            msg_id: msg.msg_id,
            queued_at: payload.queued_at,
            ttl_minutes: ttl,
          })
          await supabase.from('email_send_log').insert({
            message_id: payload.message_id,
            template_name: payload.label || queue,
            recipient_email: payload.log_recipient || payload.to,
            status: 'dlq',
            error_message: `TTL exceeded (${ttl} minutes)`,
          })
          const { error: ttlDlqError } = await supabase.rpc('move_to_dlq', {
            source_queue: queue,
            dlq_name: dlq,
            message_id: msg.msg_id,
            payload,
          })
          if (ttlDlqError) {
            console.error('Failed to move expired message to DLQ', { queue, msg_id: msg.msg_id, error: ttlDlqError })
          }
          continue
        }
      }

      // Move to DLQ if max retries exceeded
      if (msg.read_ct > MAX_RETRIES) {
        await supabase.from('email_send_log').insert({
          message_id: payload.message_id,
          template_name: payload.label || queue,
          recipient_email: payload.log_recipient || payload.to,
          status: 'dlq',
          error_message: `Max retries (${MAX_RETRIES}) exceeded`,
        })
        const { error: retryDlqError } = await supabase.rpc('move_to_dlq', {
          source_queue: queue,
          dlq_name: dlq,
          message_id: msg.msg_id,
          payload,
        })
        if (retryDlqError) {
          console.error('Failed to move max-retry message to DLQ', { queue, msg_id: msg.msg_id, error: retryDlqError })
        }
        continue
      }

      // Guard: skip if another worker already sent this message (VT expired race)
      if (payload.message_id) {
        const { data: alreadySent } = await supabase
          .from('email_send_log')
          .select('id')
          .eq('message_id', payload.message_id)
          .eq('status', 'sent')
          .maybeSingle()

        if (alreadySent) {
          console.warn('Skipping duplicate send (already sent)', {
            queue,
            msg_id: msg.msg_id,
            message_id: payload.message_id,
          })
          // The first run may have died between the send and the report
          // (mark_settlement_notice_sent is idempotent).
          await reportNotice(supabase, queue, payload)
          const { error: dupDelError } = await supabase.rpc('delete_email', {
            queue_name: queue,
            message_id: msg.msg_id,
          })
          if (dupDelError) {
            console.error('Failed to delete duplicate message from queue', { queue, msg_id: msg.msg_id, error: dupDelError })
          }
          continue
        }
      }

      try {
        await sendEmail({
          to: payload.to,
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
          // Same message re-read after a VT expiry must not be sent twice
          idempotencyKey: payload.idempotency_key ?? payload.message_id,
        })

        // Log success
        await supabase.from('email_send_log').insert({
          message_id: payload.message_id,
          template_name: payload.label || queue,
          recipient_email: payload.log_recipient || payload.to,
          status: 'sent',
        })
        await reportNotice(supabase, queue, payload)

        // Delete from queue
        const { error: delError } = await supabase.rpc('delete_email', {
          queue_name: queue,
          message_id: msg.msg_id,
        })
        if (delError) {
          console.error('Failed to delete sent message from queue', { queue, msg_id: msg.msg_id, error: delError })
        }
        totalProcessed++
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error)
        console.error('Email send failed', {
          queue,
          msg_id: msg.msg_id,
          read_ct: msg.read_ct,
          error: errorMsg,
        })

        // Log every send failure to email_send_log for visibility
        await supabase.from('email_send_log').insert({
          message_id: payload.message_id,
          template_name: payload.label || queue,
          recipient_email: payload.log_recipient || payload.to,
          status: 'failed',
          error_message: errorMsg.slice(0, 1000),
        })

        if (error instanceof EmailSendError && error.status === 429) {
          const retryAfterSecs = error.retryAfterSeconds ?? 60
          await supabase
            .from('email_send_state')
            .update({
              retry_after_until: new Date(
                Date.now() + retryAfterSecs * 1000
              ).toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('id', 1)

          // Stop processing — remaining messages stay in queue (VT expires, retried next cycle)
          return new Response(
            JSON.stringify({ processed: totalProcessed, stopped: 'rate_limited' }),
            { headers: { 'Content-Type': 'application/json' } }
          )
        }

        // Non-429 errors: message stays invisible until VT expires, then retried
      }

      // Small delay between sends to smooth bursts
      if (i < messages.length - 1) {
        await new Promise((r) => setTimeout(r, sendDelayMs))
      }
    }
  }

  return new Response(
    JSON.stringify({ processed: totalProcessed }),
    { headers: { 'Content-Type': 'application/json' } }
  )
})
