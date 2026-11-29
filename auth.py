"""Şifre hash'leme (masaüstü uygulamasıyla aynı yöntem): PBKDF2-SHA256, tuzlu.
Düz metin şifre hiçbir yerde saklanmaz."""
import base64
import hashlib
import hmac
import os

ITERATIONS = 200_000


def hash_password(password):
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, ITERATIONS)
    return 'pbkdf2_sha256${}${}${}'.format(
        ITERATIONS, base64.b64encode(salt).decode(), base64.b64encode(digest).decode())


def verify_password(password, stored):
    try:
        algo, iterations, salt_b64, digest_b64 = stored.split('$')
        if algo != 'pbkdf2_sha256':
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, int(iterations))
        return hmac.compare_digest(digest, expected)
    except (ValueError, TypeError, AttributeError):
        return False


def fingerprint(secret):
    """Oturum damgası: şifre değişince eski oturumlar geçersiz olur."""
    return hashlib.sha256(('nobet-session:' + secret).encode('utf-8')).hexdigest()[:16]
