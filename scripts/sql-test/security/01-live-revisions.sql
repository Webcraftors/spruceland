-- Functions whose live version is stricter than the one in migrations 0003-0009 (read from the live database,
-- 2026-12-31). Loaded after 0009 so the attack tests meet what is really running. Test use only.

CREATE OR REPLACE FUNCTION public.encode_mailto_component(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
DECLARE
    v_bytes bytea := convert_to(p_value, 'UTF8');
    v_result text := '';
    v_byte integer;
    i integer;
BEGIN
    IF octet_length(v_bytes) = 0 THEN
        RETURN '';
    END IF;
    FOR i IN 0..octet_length(v_bytes)-1 LOOP
        v_byte := get_byte(v_bytes, i);
        IF v_byte BETWEEN 65 AND 90
           OR v_byte BETWEEN 97 AND 122
           OR v_byte BETWEEN 48 AND 57
           OR v_byte IN (45,46,95,126)
        THEN
            v_result := v_result || chr(v_byte);
        ELSE
            v_result := v_result || '%' ||
                upper(lpad(to_hex(v_byte), 2, '0'));
        END IF;
    END LOOP;
    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.can_access_breakdown_media(p_breakdown_id uuid, p_write boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT
        auth.uid() IS NOT NULL
        AND public.is_active_user() IS TRUE
        AND p_breakdown_id IS NOT NULL
        AND p_write IS NOT NULL
        AND EXISTS (
            SELECT 1
            FROM public.breakdowns b
            JOIN public.organizations o
              ON o.id = b.organization_id
            WHERE b.id = p_breakdown_id
              AND o.status = 'active'
              AND CASE
                  WHEN p_write THEN
                      b.cancelled_at IS NULL
                      AND b.reported_by = auth.uid()
                      AND (
                          public.is_stgl(
                              'breakdown.manage'
                          ) IS TRUE
                          OR (
                              public.has_org_permission(
                                  b.organization_id,
                                  'breakdown.report'
                              ) IS TRUE
                              AND public.user_can_see_location(
                                  auth.uid(),
                                  b.organization_id,
                                  b.location_id
                              ) IS TRUE
                          )
                      )
                  ELSE
                      public.is_stgl(
                          'breakdown.manage'
                      ) IS TRUE
                      OR public.is_stgl(
                          'job.manage'
                      ) IS TRUE
                      OR EXISTS (
                          SELECT 1
                          FROM public.jobs j
                          WHERE j.breakdown_id = b.id
                            AND j.assigned_technician_id =
                                auth.uid()
                            AND public.is_stgl(
                                'job.execute'
                            ) IS TRUE
                      )
                      OR (
                          public.has_org_permission(
                              b.organization_id,
                              'breakdown.view'
                          ) IS TRUE
                          AND public.user_can_see_location(
                              auth.uid(),
                              b.organization_id,
                              b.location_id
                          ) IS TRUE
                      )
              END
        );
$function$;

CREATE OR REPLACE FUNCTION public.get_job_card(p_job_card_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_c public.job_cards%ROWTYPE;
    v_job public.jobs%ROWTYPE;
BEGIN
    IF auth.uid() IS NULL
       OR public.is_active_user() IS NOT TRUE
       OR p_job_card_id IS NULL
    THEN
        RAISE EXCEPTION 'Job card access denied'
            USING ERRCODE = '42501';
    END IF;
    SELECT *
    INTO v_c
    FROM public.job_cards
    WHERE id = p_job_card_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Job card access denied'
            USING ERRCODE = '42501';
    END IF;
    SELECT *
    INTO v_job
    FROM public.jobs
    WHERE id = v_c.job_id;
    IF NOT FOUND
       OR v_c.organization_id
          IS DISTINCT FROM v_job.organization_id
    THEN
        RAISE EXCEPTION 'Job card access denied'
            USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = v_job.organization_id
          AND o.status = 'active'
    ) THEN
        RAISE EXCEPTION 'Job card access denied'
            USING ERRCODE = '42501';
    END IF;
    -- Managers, currently authorized technicians and
    -- authorized client users may access job cards.
    IF (
        public.is_stgl('job.manage') IS TRUE
        OR (
            public.is_stgl('job.execute') IS TRUE
            AND (
                v_job.assigned_technician_id = auth.uid()
                OR v_c.technician_id = auth.uid()
            )
        )
        OR (
            public.has_org_permission(
                v_job.organization_id,
                'breakdown.view'
            ) IS TRUE
            AND public.user_can_see_location(
                auth.uid(),
                v_job.organization_id,
                v_job.location_id
            ) IS TRUE
        )
    ) IS NOT TRUE
    THEN
        RAISE EXCEPTION 'Job card access denied'
            USING ERRCODE = '42501';
    END IF;
    RETURN to_jsonb(v_c)
        || jsonb_build_object(
            'is_superseded',
            EXISTS (
                SELECT 1
                FROM public.job_cards x
                WHERE x.supersedes_job_card_id = v_c.id
            )
        );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_breakdown_email_draft(p_breakdown_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_b public.breakdowns%ROWTYPE;
    v_d public.breakdown_email_drafts%ROWTYPE;
    v_recipients text;
BEGIN
    IF auth.uid() IS NULL
       OR public.is_active_user() IS NOT TRUE
       OR p_breakdown_id IS NULL
    THEN
        RAISE EXCEPTION 'Breakdown access denied'
            USING ERRCODE = '42501';
    END IF;
    SELECT *
    INTO v_b
    FROM public.breakdowns
    WHERE id = p_breakdown_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Breakdown access denied'
            USING ERRCODE = '42501';
    END IF;
    IF public.can_access_breakdown_media(
        p_breakdown_id, false
    ) IS NOT TRUE
    THEN
        RAISE EXCEPTION 'Breakdown access denied'
            USING ERRCODE = '42501';
    END IF;
    -- Email drafts are intended for the original reporter,
    -- authorized client users and STGL breakdown managers.
    IF (
        v_b.reported_by = auth.uid()
        OR public.is_stgl(
            'breakdown.manage'
        ) IS TRUE
        OR (
            public.has_org_permission(
                v_b.organization_id,
                'breakdown.view'
            ) IS TRUE
            AND public.user_can_see_location(
                auth.uid(),
                v_b.organization_id,
                v_b.location_id
            ) IS TRUE
        )
    ) IS NOT TRUE
    THEN
        RAISE EXCEPTION 'Email draft access denied'
            USING ERRCODE = '42501';
    END IF;
    SELECT *
    INTO v_d
    FROM public.breakdown_email_drafts
    WHERE breakdown_id = p_breakdown_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    -- Encode recipients individually, retaining separators.
    SELECT COALESCE(
        string_agg(
            replace(
                public.encode_mailto_component(r.email),
                '%40',
                '@'
            ),
            ',' ORDER BY r.ordinality
        ),
        ''
    )
    INTO v_recipients
    FROM unnest(v_d.to_recipients)
         WITH ORDINALITY AS r(email, ordinality);
    RETURN to_jsonb(v_d) ||
        jsonb_build_object(
            'mailto',
                'mailto:' || v_recipients
                || '?subject='
                || public.encode_mailto_component(
                    coalesce(v_d.subject, '')
                )
                || '&body='
                || public.encode_mailto_component(
                    coalesce(v_d.body, '')
                ),
            'delivery_confirmed',
                v_d.status = 'sent_confirmed'
        );
END;
$function$;
