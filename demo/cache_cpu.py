"""Ephemeral KV cache for a single CPU-only, serial Kronos prediction."""


def cpu_cache(predictor, torch):
    m = predictor.model
    original = predictor.predict_batch

    def predict_batch(*args, **kwargs):
        base = m.decode_s1
        states = []
        hidden = None

        def step(pre, post, stamp, padding_mask=None):
            nonlocal hidden
            b, end = pre.shape
            if padding_mask is not None or m.training or stamp is None:
                raise ValueError("Expected inference on a complete sequence")
            first = hidden is None
            if first:
                if end != 128:
                    raise ValueError("Unexpected context")
                share = all(
                    torch.equal(y, y[:1].expand_as(y)) for y in (pre, post, stamp)
                )
                if share:
                    pre, post, stamp = pre[:1], post[:1], stamp[:1]
            else:
                if end != hidden.size(1) + 1:
                    raise ValueError("Expected append")
                pre, post, stamp = pre[:, -1:], post[:, -1:], stamp[:, -1:]
            x = m.embedding([pre, post]) + m.time_emb(stamp)
            n, t, _ = x.size()
            for j, block in enumerate(m.transformer):
                a = block.self_attn
                h = block.norm1(x)

                def project(layer):
                    return layer(h).reshape(n, t, a.n_heads, a.head_dim).transpose(1, 2)

                q, k, v = project(a.q_proj), project(a.k_proj), project(a.v_proj)
                c, s = a.rotary._update_cos_sin_cache(q, end)

                def rope(y):
                    return y * c[:, :, -t:] + a.rotary._rotate_half(y) * s[:, :, -t:]

                q, k = rope(q), rope(k)
                if first:
                    states.append(tuple(z.expand(b, -1, -1, -1) for z in (k, v)))
                else:
                    old_k, old_v = states[j]
                    k, v = torch.cat((old_k, k), 2), torch.cat((old_v, v), 2)
                    states[j] = (k, v)
                out = torch.nn.functional.scaled_dot_product_attention(
                    q, k, v, is_causal=first
                )
                x = x + a.out_proj(out.transpose(1, 2).reshape(n, t, -1))
                x = x + block.ffn(block.norm2(x))
            z = m.norm(x).expand(b, -1, -1)
            hidden = z if first else torch.cat((hidden, z), 1)
            return m.head(z[:, -1:]), hidden

        m.decode_s1 = step
        try:
            return original(*args, **kwargs)
        finally:
            m.decode_s1 = base
            states.clear()
            hidden = None

    predictor.predict_batch = predict_batch
