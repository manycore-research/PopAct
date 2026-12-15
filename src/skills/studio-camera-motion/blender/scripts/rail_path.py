"""Distance along a measured 3D path and rigid front/rear axle support."""
from bisect import bisect_right
from mathutils import Vector


class RailPath:
    def __init__(self, points):
        self.points = []
        self.lengths = []
        length = 0.
        for xyz in points:
            p = Vector(xyz)
            if self.points:
                delta = (p-self.points[-1]).length
                if delta < 1.e-7:
                    continue
                length += delta
            self.points.append(p)
            self.lengths.append(length)
        if len(self.points) < 2:
            raise ValueError('Need at least two distinct rail stations')

    def at(self, distance):
        if not 0 <= distance <= self.lengths[-1]:
            raise ValueError('Station beyond measured rail')
        i = min(bisect_right(self.lengths,distance)-1,len(self.points)-2)
        u = (distance-self.lengths[i]) / (self.lengths[i+1]-self.lengths[i])
        return self.points[i].lerp(self.points[i+1],u)

    def trailing(self, lead, wheelbase, direction):
        """First point behind lead exactly one wheelbase away in Euclidean distance."""
        if direction not in (-1,1) or wheelbase <= 0:
            raise ValueError('Invalid direction or wheelbase')
        from math import sqrt
        head = self.at(lead)
        boundary = bisect_right(self.lengths,lead)
        indices = range(boundary-1,-1,-1) if direction==1 else range(boundary,len(self.points))
        previous = lead
        for i in indices:
            end = self.lengths[i]
            if (self.points[i]-head).length >= wheelbase:
                start = self.at(previous)
                v = self.points[i]-start
                w = start-head
                a,b,c = v.dot(v), w.dot(v), w.dot(w)-wheelbase**2
                t = (-b + sqrt(max(0., b*b-a*c))) / a
                return previous + max(0.,min(1.,t))*(end-previous)
            previous = end
        raise ValueError('Insufficient rail behind lead for rigid wheelbase')
